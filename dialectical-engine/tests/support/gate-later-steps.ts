// What the preview gate stand-in (tests/support/preview-gate-stubs.ts) knows of the calls beyond a debate's own arguing and
// its story: the story's charts, the suggestions, the web step, a dig's rewrite and climb, the final report, the main-answer
// update, the public debate's two checks, a public report, the ask page's clarify call and the question check every ask passes
// (on the preview it goes through the Anthropic gate since 2026-11-02; a healthy question by default), and the path steps after Start
// (V4 start step: the gap round, each path's answer so far and its check, story v5 and its check). One row per contract id, and one
// valid default reply per kind, written from the request's own material, in the language the request names.
//
// A contract with no row here (or in the stand-in's own classifier) is "UNKNOWN" at the gate: a billed vendor 500, recorded,
// and every practice test refuses an UNKNOWN request. tests/unit/preview-gate-stand-in-coverage.test.ts reads the code's own
// contract ids and call sites, so a new one that nobody told the stand-in fails there first, with its name.
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
// V4 start step (Task 52): story v5's check names its own eight criteria.
import { STORY_PATHS_CHECK_CRITERIA } from "@debateai/story";
import { readFramedMaterial, wirePacket } from "./framed-packet.js";
import type { StubLanguage } from "./preview-gate-stubs.js";

export type LaterGateKind = "STORY_CHARTS" | "SUGGESTIONS" | "PATH_REWRITE_WRITER" | "PATH_REWRITE_CHECKER" | "REPORT_ANSWER" | "REPORT_ANSWER_CHECK"
  | "REPORT_STORY" | "REPORT_STORY_CHECK" | "CONTRIBUTION_CHECK" | "DIG_CHECK" | "PUBLIC_REPORT_CHECK" | "ASK_CLARIFY" | "DIG_BRIEF" | "WEB_PLAN" | "WEB_DIG_PLAN" | "WEB_READ_ALL"
  | "WEB_PICK" | "WEB_READ_TOP" | "WEB_PREPICK" | "QUESTION_CHECK" | "START_LIST" | "START_MERGE" | "START_MERGE_LATE" | "START_COMBINE" | "START_FIT"
  // V4 start step (Task 52): the path steps after Start: the gap round, each path's answer so far and its check, and story v5 and its check.
  | "PATH_GAP" | "PATH_OUTCOME_WRITER" | "PATH_OUTCOME_CHECKER" | "STORY_PATHS" | "STORY_PATHS_CHECK"
  // The report PDF's graphics (design 2026-12-17).
  | "REPORT_GRAPHIC"
  // The end game, stage 1: its writer, its check, an attack on it and its repair.
  | "END_GAME_WRITE" | "END_GAME_CHECK" | "END_GAME_ATTACK" | "END_GAME_REPAIR"
  // Its stage 2: the two calls on one thing the debate left open.
  | "LEFTOVER_ATTACK" | "LEFTOVER_REPLY";

/** Every version is a row of its own: a new version may ask for a new form, so it is new to the stand-in until someone looks. */
export const LATER_CONTRACT_KINDS: Readonly<Record<string, LaterGateKind>> = Object.freeze({
  "story.charts.v2": "STORY_CHARTS",
  "web.suggest.v1": "SUGGESTIONS", "web.suggest-dig.v1": "SUGGESTIONS",
  "path-rewrite.writer.v1": "PATH_REWRITE_WRITER", "path-rewrite.writer.v2": "PATH_REWRITE_WRITER",
  "path-rewrite.checker.v1": "PATH_REWRITE_CHECKER", "path-rewrite.checker.v2": "PATH_REWRITE_CHECKER",
  "report.answer.v1": "REPORT_ANSWER", "report.answer.v2": "REPORT_ANSWER", "report.answer.v3": "REPORT_ANSWER", "report.answer.v4": "REPORT_ANSWER",
  "report.answer.later.v1": "REPORT_ANSWER", "report.answer.later.v2": "REPORT_ANSWER", "report.answer.later.v3": "REPORT_ANSWER", "report.answer.later.v4": "REPORT_ANSWER",
  "report.answer-check.v1": "REPORT_ANSWER_CHECK", "report.answer-check.v2": "REPORT_ANSWER_CHECK", "report.answer-check.v3": "REPORT_ANSWER_CHECK",
  "report.story.v1": "REPORT_STORY", "report.story-check.v1": "REPORT_STORY_CHECK",
  // V4 start step, Tasks 50b and 50c (sealed 17 Nov): the three that say how a stated goal fares. Their forms are the versions before
  // them, so the same defaults answer them.
  "report.answer.v5": "REPORT_ANSWER", "report.answer.later.v5": "REPORT_ANSWER", "report.answer-check.v4": "REPORT_ANSWER_CHECK",
  // The plain-words drafts: the writers that speak about the question only, with the purpose ending, the check that says so, the
  // story whose short answer is its own words, and the rewrite that says the person's view as theirs. Their forms are the versions
  // before them, so the same defaults answer them.
  "report.answer.v6": "REPORT_ANSWER", "report.answer.follow-ups.v6": "REPORT_ANSWER", "report.answer.later.v6": "REPORT_ANSWER",
  "report.answer.later.follow-ups.v6": "REPORT_ANSWER", "report.answer-check.v5": "REPORT_ANSWER_CHECK",
  "report.story.v2": "REPORT_STORY", "report.story-check.v2": "REPORT_STORY_CHECK",
  "path-rewrite.writer.v3": "PATH_REWRITE_WRITER", "path-rewrite.checker.v3": "PATH_REWRITE_CHECKER",
  // What a dig gives back: the rewrite's v4 form adds what was settled and left open, the update's writers add what moved (both
  // answered by their kind's default, which reads the contract id); the story v3 and its check keep v2's forms.
  "path-rewrite.writer.v4": "PATH_REWRITE_WRITER", "path-rewrite.checker.v4": "PATH_REWRITE_CHECKER",
  "answer-update.v1": "REPORT_ANSWER", "answer-update.follow-ups.v1": "REPORT_ANSWER", "answer-update.later.v1": "REPORT_ANSWER",
  "answer-update.later.follow-ups.v1": "REPORT_ANSWER", "answer-update-check.v1": "REPORT_ANSWER_CHECK",
  "report.story.v3": "REPORT_STORY", "report.story-check.v3": "REPORT_STORY_CHECK",
  // The report's story version 4 (a short answer that gives the conclusion alone), in version 2's form; version 3's check goes with it.
  "report.story.v4": "REPORT_STORY",
  "public.contribution-check.v1": "CONTRIBUTION_CHECK", "public.report-check.v1": "PUBLIC_REPORT_CHECK",
  // The one check on a dig of a public debate: allowed, nothing named, nothing proposed.
  "public.dig-check.v1": "DIG_CHECK",
  "ask.clarify.v1": "ASK_CLARIFY",
  "question.start-check.v2": "QUESTION_CHECK",
  "question.start-check.v2.public-text": "QUESTION_CHECK",
  // A dig on a public debate, judged text by text: the same three members, with two optional ones beside a refusal.
  "question.start-check.v3.typed-texts": "QUESTION_CHECK",
  "web.plan.v1": "WEB_PLAN", "web.plan.v2": "WEB_PLAN",
  "web.plan-dig.v1": "WEB_DIG_PLAN", "web.plan-dig.v2": "WEB_DIG_PLAN", "web.plan-dig.v3": "WEB_DIG_PLAN", "web.plan-dig.v4": "WEB_DIG_PLAN",
  "web.read-all.v1": "WEB_READ_ALL", "web.read-all.v2": "WEB_READ_ALL", "web.read-all.v3": "WEB_READ_ALL",
  "web.pick.v1": "WEB_PICK", "web.pick.v2": "WEB_PICK",
  "web.read-top.v1": "WEB_READ_TOP", "web.read-top.v2": "WEB_READ_TOP",
  "web.prepick.v1": "WEB_PREPICK",
  // V4 start step (Task 22): the step before Start's list writers, merge, late merge, combine and fit.
  "start.list.v1": "START_LIST", "start.merge.v1": "START_MERGE", "start.merge-late.v1": "START_MERGE_LATE", "start.combine.v1": "START_COMBINE",
  "start.fit.v1": "START_FIT",
  // V4 start step (Task 52): the path steps after Start (drafts until Task 92 seals them). map.gap-paths.v1 is no map contract name
  // (the stand-in coverage's stale-row check proves it), so this row, not the debate map's script, answers it.
  "map.gap-paths.v1": "PATH_GAP", "path.outcome.v1": "PATH_OUTCOME_WRITER", "path.outcome-check.v1": "PATH_OUTCOME_CHECKER",
  // The path run's story (version 7, and version 6, sealed and no longer asked) and its check (version 6).
  "story.paths.v6": "STORY_PATHS", "story.paths-check.v6": "STORY_PATHS_CHECK", "story.paths.v7": "STORY_PATHS",
  // V4 start step (Task 76d): the clarifying call's version 2 (never sealed by itself: version 3 holds its words). Version 1's reply is version 2's too
  // (its sentences, place mark and care question are optional), so the same default answers it.
  "ask.clarify.v2": "ASK_CLARIFY",
  // Design Document v2 (16b): version 3, version 2 and the sentence that says the question back (sealed 17 Nov: the version the API
  // asks with). A reply without the sentence is whole (code then sends the questions alone), so the same default answers it.
  "ask.clarify.v3": "ASK_CLARIFY",
  // Version 4 (a draft): version 3's form, with the form of address in its words, so the same default answers it.
  "ask.clarify.v4": "ASK_CLARIFY",
  // Version 5 (intent first): version 4's words and the outcome question; its reply carries the outcome question too (see below).
  "ask.clarify.v5": "ASK_CLARIFY",
  // The dig brief: the small call before a dig starts (apps/api/src/dig-brief.ts reads its reply). Version 2's reply is version 1's with
  // one optional line more, so the same default answers it.
  "dig.brief.v1": "DIG_BRIEF",
  "dig.brief.v2": "DIG_BRIEF",
  // The writers whose form says the rules code holds their reply to: their replies have the forms of the versions they replace, so the
  // same defaults answer them (a dig's own rewrite v5 has v4's form, the climb's writer v3's).
  "path.outcome.v2": "PATH_OUTCOME_WRITER", "path-rewrite.writer.v5": "PATH_REWRITE_WRITER", "path-rewrite.climb-writer.v1": "PATH_REWRITE_WRITER",
  "report.graphic.v1": "REPORT_GRAPHIC",
  // Intent first, part 2: a result debate's list writers, dig planner for a path and page readers ask today's forms, so today's defaults
  // answer them; its answer so far also says what the path settles, item by item since the end game's stage 2, and its check is today's.
  "start.list.result.v1": "START_LIST",
  "web.plan-dig.result.v1": "WEB_DIG_PLAN", "web.read-all.result.v1": "WEB_READ_ALL", "web.read-top.result.v1": "WEB_READ_TOP",
  // The end game, stage 2 (Task 27): the page readers that also copy each page's complete examples; the kinds' defaults give none, in that form.
  "web.read-all.result.v2": "WEB_READ_ALL", "web.read-top.result.v2": "WEB_READ_TOP",
  "path.outcome.result.v1": "PATH_OUTCOME_WRITER", "path.outcome-check.result.v1": "PATH_OUTCOME_CHECKER",
  "path.outcome.end-game.v1": "PATH_OUTCOME_WRITER", "path.outcome-check.end-game.v1": "PATH_OUTCOME_CHECKER",
  // The end game, stage 2: a path rewritten after a dig, or by the climb, in a debate that asked for a thing also says what it settles now.
  "path-rewrite.writer.end-game.v1": "PATH_REWRITE_WRITER", "path-rewrite.checker.end-game.v1": "PATH_REWRITE_CHECKER",
  "path-rewrite.climb-writer.end-game.v1": "PATH_REWRITE_WRITER", "path-rewrite.climb-checker.end-game.v1": "PATH_REWRITE_CHECKER",
  // Their second words, in which an item may go: the kinds' defaults let none go, and name none replaced, in that form too.
  "path-rewrite.writer.end-game.v2": "PATH_REWRITE_WRITER", "path-rewrite.checker.end-game.v2": "PATH_REWRITE_CHECKER",
  "path-rewrite.climb-writer.end-game.v2": "PATH_REWRITE_WRITER", "path-rewrite.climb-checker.end-game.v2": "PATH_REWRITE_CHECKER",
  // The end game, stage 1: the writing's four calls, each its own kind (after a dig the writer and the repair also say what moved, which
  // the kind's default reads from the contract id); the story, the report's answers and its check keep today's forms.
  "end-game.write.v1": "END_GAME_WRITE", "end-game.write.after-dig.v1": "END_GAME_WRITE", "end-game.check.v1": "END_GAME_CHECK",
  "end-game.attack.v1": "END_GAME_ATTACK", "end-game.repair.v1": "END_GAME_REPAIR", "end-game.repair.after-dig.v1": "END_GAME_REPAIR",
  // Its stage 2: the writer's four also say what each open point would change.
  "end-game.write.v2": "END_GAME_WRITE", "end-game.write.after-dig.v2": "END_GAME_WRITE",
  "end-game.repair.v2": "END_GAME_REPAIR", "end-game.repair.after-dig.v2": "END_GAME_REPAIR",
  "leftover.attack.v1": "LEFTOVER_ATTACK", "leftover.reply.v1": "LEFTOVER_REPLY",
  "story.paths.end-game.v1": "STORY_PATHS",
  "report.answer.end-game.v1": "REPORT_ANSWER", "report.answer.follow-ups.end-game.v1": "REPORT_ANSWER", "report.answer.later.end-game.v1": "REPORT_ANSWER",
  "report.answer.later.follow-ups.end-game.v1": "REPORT_ANSWER", "report.answer-check.end-game.v1": "REPORT_ANSWER_CHECK",
  // The end game, stage 2 (Task 23): a first debate's gap round, told what the person asked for, answers in today's form.
  "map.gap-paths.end-game.v1": "PATH_GAP"
});

const LATER_PROSE = Object.freeze({
  en: Object.freeze({
    question: "Does the evidence hold in winter?",
    why: "It could change how far this path reaches.",
    line: "This path holds up for now.",
    summary: "The follow-up debate supported this path.",
    changed: "The follow-up debate added a reason for this path.",
    view: "The person's view was weighed against the follow-up debate.",
    answer: "The positions were argued, and the first one held up.",
    change: "A stronger, sourced objection would change the answer.",
    clarifyPurpose: "What do you want the answer for?",
    clarifyAnswers: ["To decide something", "To understand it better"],
    // Intent first: the clarifying call's version 5 also asks what the answer should give the person.
    clarifyOutcome: "What should the answer give you?",
    clarifyOutcomeAnswers: ["A complete plan", "A judgement with its reasons"],
    clarifyOutcomeSentences: ["What I want to get is: a complete plan.", "What I want to get is: a judgement with its reasons."],
    clarifyOutcomeBriefs: ["The plan names every step, in order.", null],
    noSearch: "This answer rests on reasoning that needs no outside source.",
    adds: "It adds a figure.",
    note: "The page reports one figure.",
    pathTitle: "Winter supply",
    // V4 start step (Task 52): the path steps after Start.
    gapPoints: ["Nobody has asked what this would cost to run in its first winter.", "Nobody has asked who pays if the works run late."],
    outcomeLine: "This path holds up so far.",
    outcomeSummary: "The arguing on this path supported its answer.",
    outcomeChanged: "The arguing added a reason for this path.",
    outcomeView: "The person's words were weighed against the points argued on this path.",
    // Intent first, part 2: what a result debate's path settles, one item to a line.
    outcomeSettled: "The second pier: built for the rush hour.\nThe winter timetable: kept as it is.",
    outcomeNotTaken: "Waiting for a new count",
    outcomeNotTakenWhy: "Nothing argued on this path says a new count is needed first.",
    storyHeadline: "The paths were argued, and the answer held up.",
    storySummary: "You asked a question; each path was argued on its own, and the answer weighs them all.",
    storyConfidence: "Fairly sure, until a sourced objection turns up.",
    storyPathLine: "This path came out where its answer so far says.",
    storyReason: "The answer rests on what the paths found.",
    storySections: ["What you are deciding", "What the paths found", "What would change it"],
    storyParagraph: "Each path was argued on its own terms."
  }),
  ro: Object.freeze({
    question: "Rezistă dovezile și iarna?",
    why: "Ar putea schimba cât de departe ajunge această cale.",
    line: "Această cale rezistă deocamdată.",
    summary: "Dezbaterea următoare a susținut această cale.",
    changed: "Dezbaterea următoare a adăugat un motiv pentru această cale.",
    view: "Părerea persoanei a fost cântărită față de dezbaterea următoare.",
    answer: "Pozițiile au fost argumentate, iar prima a rezistat.",
    change: "O obiecție mai puternică și cu sursă ar schimba răspunsul.",
    clarifyPurpose: "Pentru ce doriți răspunsul?",
    clarifyAnswers: ["Ca să iau o decizie", "Ca să înțeleg mai bine"],
    clarifyOutcome: "Ce ar trebui să-ți dea răspunsul?",
    clarifyOutcomeAnswers: ["Un plan complet", "O judecată cu motivele ei"],
    clarifyOutcomeSentences: ["Ce vreau să primesc este: un plan complet.", "Ce vreau să primesc este: o judecată cu motivele ei."],
    clarifyOutcomeBriefs: ["Planul numește fiecare pas, în ordine.", null],
    noSearch: "Acest răspuns se sprijină pe un raționament care nu cere o sursă din afară.",
    adds: "Adaugă o cifră.",
    note: "Pagina prezintă o cifră.",
    pathTitle: "Aprovizionarea iarna",
    // V4 start step (Task 52): the path steps after Start.
    gapPoints: ["Nimeni nu a întrebat cât ar costa funcționarea în prima iarnă.", "Nimeni nu a întrebat cine plătește dacă lucrările întârzie."],
    outcomeLine: "Această cale rezistă până acum.",
    outcomeSummary: "Argumentele de pe această cale i-au susținut răspunsul.",
    outcomeChanged: "Argumentele au adăugat un motiv pentru această cale.",
    outcomeView: "Cuvintele persoanei au fost cântărite față de argumentele de pe această cale.",
    outcomeSettled: "Al doilea debarcader: construit pentru orele de vârf.\nOrarul de iarnă: păstrat așa cum este.",
    outcomeNotTaken: "Așteptarea unei noi numărători",
    outcomeNotTakenWhy: "Nimic din ce s-a argumentat pe această cale nu spune că este nevoie mai întâi de o nouă numărătoare.",
    storyHeadline: "Căile au fost argumentate, iar răspunsul a rezistat.",
    storySummary: "Ați pus o întrebare; fiecare cale a fost argumentată separat, iar răspunsul le cântărește pe toate.",
    storyConfidence: "Destul de sigur, până când apare o obiecție cu sursă.",
    storyPathLine: "Această cale a ajuns unde spune răspunsul ei de până acum.",
    storyReason: "Răspunsul se sprijină pe ce au găsit căile.",
    storySections: ["Ce decideți", "Ce au găsit căile", "Ce l-ar schimba"],
    storyParagraph: "Fiecare cale a fost argumentată în termenii ei."
  })
});

/** What a path settles, as its writer's reply gives it: one item to a line, none disputed, each standing as the path's own answer gave it. */
export const settlesOfLines = (lines: readonly string[]) => ({
  items: lines.map((item) => ({ item, rests_on: [] as string[], disputed: false, other: null })), nothing_settled: null });
/** The most one path may settle: sixty items that fill the form's 6,000 characters, line ends included, most of them a sign of three bytes. */
export const WIDEST_ITEMS: readonly string[] = Object.freeze(Array.from({ length: 60 }, (_, at) => `Item ${String(at)}: ${String(at + 1)} g `.padEnd(99, "—")));

/**
 * The default reply to a later step's request: valid by its contract, and spending nothing further. The web planner plans no
 * search (a scenario that wants pages answers through its override), and the two public checks let everything through.
 */
export function laterStepContent(kind: LaterGateKind, chat: string, language: StubLanguage): string {
  const frame = readFramedMaterial(wirePacket(chat));
  const prose = LATER_PROSE[language];
  const text = (name: string): string | undefined => frame.fields.find((field) => field.name === name)?.content;
  const list = <T>(name: string): T[] => JSON.parse(text(name) ?? "[]") as T[];
  const satisfied = { satisfied: true, problem: null, part: null };
  // A kind's later versions may add to its form: the contract id says which version is asked.
  const contractId = readPromptFrame(wirePacket(chat) as unknown as PromptPacket).contractId;
  // A page reader asked for complete examples (the end game, stage 2): none on any page.
  const examples = contractId === "web.read-all.result.v2" || contractId === "web.read-top.result.v2" ? { examples: [] } : {};
  switch (kind) {
    // No block planned: the story keeps its text, and code still builds the ranking where it always does.
    case "STORY_CHARTS": return JSON.stringify({ question_form: "best-way", charts: [], tables: [] });
    case "SUGGESTIONS": {
      const ref = [...list<{ ref: string }>("for"), ...list<{ ref: string }>("against")][0]?.ref ?? "f1";
      return JSON.stringify({ suggestions: [{ side: "for", question: prose.question, why: prose.why, rests_on: [ref] }] });
    }
    case "PATH_REWRITE_WRITER": {
      const path = JSON.parse(text("path") ?? "{}") as { points?: { ref: string }[]; items?: { item: string; disputed: boolean; other: string | null }[] };
      const digPaths = list<{ ref: string; points?: { ref: string; on?: string; side?: string }[] }>("dig_paths");
      const refs = [...(path.points ?? []), ...digPaths.flatMap((digPath) => digPath.points ?? [])].map((point) => point.ref);
      const personWords = list<{ marked: string }>("picks").some((pick) => pick.marked !== "AI_SUGGESTION");
      // A rewrite in items gives again every item the path held, as it was (none given: the ones an answer so far settles), and says why it
      // took none of the objections that stand directly on a path of the dig; the other forms have no such members.
      const kept = path.items ?? [];
      const settles = !/^path-rewrite\.(?:climb-)?writer\.end-game\./u.test(contractId) ? {} : {
        ...settlesOfLines(prose.outcomeSettled.split("\n")),
        ...(kept.length === 0 ? {} : { items: kept.map(({ item, disputed, other }) => ({ item, rests_on: [], disputed, other })) }),
        not_taken: digPaths.flatMap((digPath) => (digPath.points ?? []).filter((point) => point.on === digPath.ref && point.side === "against"))
          .map((point) => ({ point: point.ref, what: prose.outcomeNotTaken, why: prose.outcomeNotTakenWhy, path: null })) };
      // v4: nothing settled and nothing left open, as a dig that found nothing new says.
      return JSON.stringify({ line: prose.line, summary: prose.summary,
        what_changed: [{ text: prose.changed, rests_on: [refs[0] ?? "P1"] }], fate: "HELD_UP",
        view: personWords ? { outcome: "NOT_SETTLED", scope: "PATH", reason: prose.view } : null,
        dig_paths: digPaths.map((digPath) => ({ position_ref: digPath.ref, line: prose.line, fate: "HELD_UP" })),
        ...settles,
        ...(["path-rewrite.writer.v4", "path-rewrite.writer.v5", "path-rewrite.writer.end-game.v1", "path-rewrite.writer.end-game.v2"].includes(contractId) ? { settled: "", still_open: null } : {}) });
    }
    case "PATH_REWRITE_CHECKER": return JSON.stringify(satisfied);
    // A main-answer update's own writer (answer-update v1) also says what moved; nothing settled or left open.
    case "REPORT_ANSWER": return JSON.stringify({ segments: [{ text: prose.answer, rests_on: [] }],
      ...(contractId.startsWith("answer-update.") ? { moved: prose.changed, settled: "", still_open: null } : {}) });
    case "REPORT_ANSWER_CHECK": return JSON.stringify(satisfied);
    // None fits: the report prints as it is.
    case "REPORT_GRAPHIC": return JSON.stringify({ graphics: [] });
    case "REPORT_STORY": return JSON.stringify({ short_answer: prose.answer, what_would_change: prose.change, how_it_went: [], still_open: [] });
    case "REPORT_STORY_CHECK": return JSON.stringify({ ...satisfied, misleading: false });
    case "CONTRIBUTION_CHECK": return JSON.stringify({ verdict: "ALLOW", reason: null });
    // The one check's answer form: the call's own marker back, as the runner takes only an answer bound to its call.
    case "DIG_CHECK": return JSON.stringify({ call: /[0-9a-f]{32}/u.exec(readPromptFrame(wirePacket(chat) as unknown as PromptPacket).fence)?.[0] ?? "",
      verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null, possibly_illegal: false });
    case "PUBLIC_REPORT_CHECK": return JSON.stringify({ verdict: "NOT_FOUND", reason: null, quote: null });
    // Version 5 adds the outcome question: a brief for the answer that asks for a thing, none for the judgement.
    case "ASK_CLARIFY": return JSON.stringify({ questions: [], purpose: { text: prose.clarifyPurpose, answers: prose.clarifyAnswers },
      ...(contractId === "ask.clarify.v5" ? { outcome: { text: prose.clarifyOutcome, answers: prose.clarifyOutcomeAnswers,
        sentences: prose.clarifyOutcomeSentences, briefs: prose.clarifyOutcomeBriefs } } : {}) });
    case "DIG_BRIEF": return JSON.stringify({ goal_question: prose.question, candidates: [prose.line, prose.summary], done_when: prose.why,
      already_found: [], questions: [], needs_facts: false, note_for_debaters: prose.summary });
    // The check's answer form (apps/api/src/question-check/verdict.ts): the call's own marker back, no subject, healthy.
    case "QUESTION_CHECK": return JSON.stringify({ call: /[0-9a-f]{32}/u.exec(readPromptFrame(wirePacket(chat) as unknown as PromptPacket).fence)?.[0] ?? "",
      subject: "NONE", healthy: true });
    case "WEB_PLAN": {
      const answers = list<{ answer_id: string }>("answers").map((answer) =>
        ({ answer_id: answer.answer_id, needs_search: false, reason: prose.noSearch, pace: null, searches: [] }));
      return JSON.stringify(frame.contractId === "web.plan.v1" ? { answers } : { country: null, answers });
    }
    case "WEB_DIG_PLAN": return JSON.stringify(frame.contractId === "web.plan-dig.v1"
      ? { searches: list<{ pick_id: string }>("picks").map((pick) => ({ pick_id: pick.pick_id, pace: "normal", query: prose.question })) }
      : { country: null, needs_search: false, reason: prose.noSearch, pace: null, searches: [] });
    case "WEB_READ_ALL": return JSON.stringify({ pages: list<{ page_id: string }>("pages").map((page) => ({ page_id: page.page_id, grade: 2, adds: prose.adds,
      ...(frame.contractId === "web.read-all.v1" ? {} : { note: prose.note }), extracts: [], ...examples })) });
    // Reader 1's choice of pages to read whole: the first ones it may read, in search order.
    case "WEB_PREPICK": return JSON.stringify({ read: list<{ page_id: string }>("pages").map((page) => page.page_id).slice(0, Number(text("top_count") ?? "5")) });
    case "WEB_PICK": return JSON.stringify({ top: list<{ page_id: string }>("pages").map((page) => page.page_id).slice(0, Number(text("top_count") ?? "3")) });
    case "WEB_READ_TOP": return JSON.stringify({ pages: list<{ page_id: string }>("pages").map((page) => ({ page_id: page.page_id, grade: 3, extracts: [], ...examples })),
      worth_looking_into: [] });
    // The step before Start: one path from each angle given; every suggestion a path of its own, nothing marked a repeat, no card, no
    // suggestion; the combine's one path; the person's own view fits no chosen path.
    case "START_LIST": return JSON.stringify({ paths: list<{ angle_id: string }>("angles").map((angle, at) =>
      ({ angle_id: angle.angle_id, title: `${prose.pathTitle} ${String(at + 1)}`, question: prose.question, why: prose.why })) });
    case "START_MERGE": return JSON.stringify({ repeats: [], paths: list<{ id: string }>("suggestions").map((one) => ({ ids: [one.id], title: null, question: null })),
      cards: [], suggestions: [] });
    case "START_MERGE_LATE": return JSON.stringify({ repeats: [],
      paths: list<{ id: string }>("new_suggestions").map((one) => ({ ids: [one.id], title: null, question: null })), fits: [] });
    case "START_COMBINE": return JSON.stringify({ title: prose.pathTitle, question: prose.question });
    case "START_FIT": return JSON.stringify({ fits: null });
    // V4 start step (Task 52): the path steps after Start. The gap round names one point not raised yet, for the first path given (none
    // left: nothing missing); each path's answer so far rests on its first point and has its verdict exactly when the person's own words
    // are there; story v5 gives every path given its line and its own fate, in order, citing only a point given; both checks are satisfied.
    case "PATH_GAP": {
      const raised = new Set(list<string>("already_raised"));
      const text = prose.gapPoints.find((point) => !raised.has(point));
      return JSON.stringify({ points: text === undefined ? [] : [{ text, path: list<{ id: string }>("paths")[0]?.id ?? null }] });
    }
    case "PATH_OUTCOME_WRITER": {
      const ref = list<{ ref: string }>("points")[0]?.ref;
      return JSON.stringify({ line: prose.outcomeLine, summary: prose.outcomeSummary, fate: "HELD_UP",
        what_changed: [{ text: prose.outcomeChanged, rests_on: ref === undefined ? [] : [ref] }],
        view: list<string>("own_words").length > 0 ? { outcome: "NOT_SETTLED", scope: "PATH", reason: prose.outcomeView } : null,
        // Stage 1's result writer (path.outcome.result.v1) says what the path settles as one text.
        ...(contractId === "path.outcome.result.v1" ? { settled: prose.outcomeSettled } : {}),
        // A result debate's writer (path.outcome.end-game.v1) also says what the path settles, and why it took none of the objections that stand
        // directly on the path; today's strict form has no such members.
        ...(contractId === "path.outcome.end-game.v1" ? { ...settlesOfLines(prose.outcomeSettled.split("\n")),
          not_taken: list<{ ref: string; on: string; side?: string }>("points").filter((point) => point.on === "path" && point.side === "against")
            .map((point) => ({ point: point.ref, what: prose.outcomeNotTaken, why: prose.outcomeNotTakenWhy, path: null })) } : {}) });
    }
    case "PATH_OUTCOME_CHECKER": return JSON.stringify(satisfied);
    case "STORY_PATHS": {
      const cite = list<{ ref: string }>("points").slice(0, 1).map((point) => point.ref);
      const entry = (body: string) => ({ text: body, node_refs: cite });
      return JSON.stringify({
        short: { headline: prose.storyHeadline, summary: prose.storySummary, confidence: prose.storyConfidence,
          paths: list<{ id: string; fate?: string }>("paths").map((path) => ({ position_ref: path.id, fate: path.fate ?? "SET_ASIDE",
            line: prose.storyPathLine, node_refs: cite })),
          change: entry(prose.change) },
        why: { reasons: [entry(prose.storyReason)] },
        reviewer_note: null,
        long: { sections: prose.storySections.map((title) => ({ title, paragraphs: [entry(prose.storyParagraph)] })) }
      });
    }
    case "STORY_PATHS_CHECK": return JSON.stringify({ satisfied: true, misleading: false, objection: null,
      criteria: Object.fromEntries(STORY_PATHS_CHECK_CRITERIA.map((name) => [name, true])) });
    // The end game, stage 1: an answer of one line that no ref is claimed for, every notebook entry given taken as used; the check finds no
    // gap and an attack nothing; the repair returns the same answer and says what checking changed. After a dig, nothing settled or left open.
    // Stage 2: one line on what each entry still open or not argued would change.
    case "END_GAME_WRITE":
    case "END_GAME_REPAIR": return JSON.stringify({ title: prose.pathTitle,
      parts: [{ heading: null, lines: [{ text: prose.line, state: "not_argued", other: null, why: null, rests_on: [] }] }], choices: [],
      entries: list<{ ref: string }>("notebook").map((entry) => ({ entry: entry.ref, used: true, why: null })),
      why_this_version: prose.why, stands_against: "", what_next: prose.change,
      ...(contractId.endsWith(".v2") ? { would_change: list<{ ref: string; status?: string }>("notebook")
        .filter((entry) => entry.status === "still open" || entry.status === "not argued").map((entry) => ({ entry: entry.ref, text: prose.change })) } : {}),
      ...(kind === "END_GAME_REPAIR" ? { checking_changed: prose.why } : {}),
      ...(contractId.includes(".after-dig.") ? { moved: prose.change, settled: "", still_open: null } : {}) });
    case "END_GAME_CHECK": return JSON.stringify({ gaps: [] });
    case "END_GAME_ATTACK": return JSON.stringify({ found: null, why: null, fix: null, line: null });
    // Stage 2: the first AI proposes one line for what was left open, and the second takes it as it stands.
    case "LEFTOVER_ATTACK": return JSON.stringify({ change: prose.line, why: prose.why });
    case "LEFTOVER_REPLY": return JSON.stringify({ agrees: true, answer_now: prose.line, why: prose.why });
  }
}
