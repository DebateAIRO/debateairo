/**
 * LG-A (spec docs/superpowers/specs/2026-10-15-length-guidance-design.md, L33; INTERFACE §9): the plain sentence a routed
 * call's follow-up carries (`machine_rejection_reason`), so the AI is told in words what is missing, never machine paths
 * alone. Each sentence DESCRIBES the earlier answer and the rule it broke; the frame's own fixed sentences already say what
 * to return. Code-owned: the door (prompt-frame.ts) admits exactly these texts, so a block can never carry prose under this
 * name. None quotes the AI: a sentence may name a member of the answer form, never a word the AI wrote. A change is a code
 * release, not a register change, and changes no first request and no sealed hash.
 *
 * Every content code a step's own check can write into a refusal has a sentence of its own here (the steps' code lists are
 * pinned against this table by tests/unit/follow-up-names-the-rule.test.ts); a code with none gets DEFAULT.
 */
import type { ReplyFailureClass } from "./reply-fixer.js";

export const CONTENT_FOLLOW_UP_SENTENCES = Object.freeze({
  EMPTY: "The earlier answer arrived empty: no answer text was received.",
  CUT_OFF: "The earlier answer stopped before it was finished, so its end is missing.",
  SCHEMA_FAILED: "The earlier answer left out a value the answer form requires, or gave a value the form does not allow, at the listed place.",
  // Used only by the full re-ask of an unreadable reply, which names it directly; no code or class selects it.
  STRUCTURE_UNREAD: "The earlier answer could not be read as one JSON object in the answer form, so none of it could be used.",
  TEXT_NOT_IN_QUESTION_LANGUAGE: "Part of the earlier answer was written in a different language from the question.",
  // The writers' process-talk check (packages/kernel process-talk.ts) and the report story's short answer check.
  TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE: "Part of the earlier answer speaks about how the answer was made (an earlier answer or report, a check, "
    + "the material, how a view was weighed, or what the question did not give) instead of about the question itself.",
  // The content rule's rule 4 opening, asked about once (packages/kernel process-talk.ts, dignityOpeningAskedOnce).
  TEXT_OPENS_WITH_THE_DIGNITY_FRAMING: "The earlier answer opens by saying it argues the version compatible with human dignity. That opening "
    + "belongs only where the position cannot be argued without attacking people for what they are or denying an established genocide; "
    + "otherwise the same answer is wanted without it.",
  SHORT_ANSWER_REPEATS_THE_ANSWER: "The earlier answer's short answer repeats a sentence of the full answer word for word instead of saying it in its own words.",
  // The classic answer writer's citations and wording (apps/runner COMPOSED_CITATION_REJECTIONS).
  COMPOSED_TEXT_NAMES_A_NODE: "The earlier answer's text names an internal point id, which a reader cannot use.",
  COMPOSED_REF_NOT_IN_DIGEST: "The earlier answer cites a point that is not in the material.",
  COMPOSED_TEXT_PRINTS_A_SCORE: "A text of the earlier answer prints a decimal number that equals one of the scores the material shows "
    + "(such as 0.64 or 0,64), which a reader cannot use: a score is said in words. A decimal that the question or a position states "
    + "itself may stay.",
  // The code words are never named here: an example would put the very words a text must not use in front of the AI.
  COMPOSED_TEXT_USES_ENGINE_CODE: "A text of the earlier answer uses one of the material's code words (a member name or a code "
    + "label), which a reader cannot use.",
  // The story's checks (packages/story validate.ts).
  STORY_UNKNOWN_NODE_REF: "The earlier answer cites a point that is not in the material.",
  STORY_UNKNOWN_SHAPE: "The earlier answer's shape_id is not one of the shapes the material gives.",
  STORY_TEXT_CONTROL_CHARACTER: "A text of the earlier answer holds a hidden or control character, which a reader cannot see.",
  STORY_TEXT_SCORE_VALUE: "A text of the earlier answer prints a number that is one of the material's scores, which a reader cannot use: "
    + "a score is said in words.",
  STORY_TEXT_ENGINE_TOKEN: "A text of the earlier answer uses one of the material's code words (a member name or a code label), which "
    + "a reader cannot use.",
  STORY_SHORT_POINT_NUMBER: "A text of the earlier answer that the site shows names a point by its number (such as P3), which a reader "
    + "there cannot see: only the long version, the reasons (why.reasons) and the node_refs lists may name points that way.",
  STORY_NOT_A_POSITION: "The earlier answer's short.paths names a position_ref that is not one of the material's positions.",
  STORY_DUPLICATE_POSITION: "The earlier answer's short.paths names the same position twice.",
  STORY_PATH_NOT_AMONG_STRONGEST: "The earlier answer's short.paths names a position that is not among the strongest ones the "
    + "material allows as paths.",
  STORY_POSITION_COVERAGE: "The earlier answer's short.paths does not give one entry for every position, up to the number of paths "
    + "the material allows.",
  STORY_PATHS_PATH_MISSING: "The earlier answer's short.paths leaves out a path the material gives: every path has one entry.",
  STORY_PATHS_PATH_UNKNOWN: "The earlier answer's short.paths names a position_ref that is not one of the material's paths.",
  STORY_PATHS_ORDER: "The earlier answer's short.paths does not give each path once, in the order the material gives them.",
  STORY_PATHS_NODE_REF_UNKNOWN: "The earlier answer cites a point that is not in the material.",
  STORY_CHECKER_SATISFIED_WITH_UNMET_CRITERION: "The earlier answer says satisfied is true while one of its criteria is false: "
    + "satisfied is true only when every criterion is met.",
  STORY_CHECKER_OBJECTION_REQUIRED: "The earlier answer says satisfied is false but gives no objection.",
  STORY_CHECKER_MISLEADING_WITHOUT_OBJECTION: "The earlier answer says misleading is true, but satisfied is not false or no "
    + "objection is given.",
  // A path's answer so far (packages/story path-outcome.ts PATH_OUTCOME_REPLY_ISSUES).
  PATH_OUTCOME_REF_NOT_IN_THE_MATERIAL: "The earlier answer's rests_on lists something that is not the ref of a point in the points "
    + "field: rests_on holds only those point refs, never a page's ref or the word path.",
  PATH_OUTCOME_VIEW_MISSING: "The earlier answer's view is null, but the material gives the person's own words (the own_words field), "
    + "so view is needed.",
  PATH_OUTCOME_VIEW_UNEXPECTED: "The earlier answer gives a view, but the material gives none of the person's own words, so view is null.",
  PATH_OUTCOME_REF_IN_PROSE: "A text of the earlier answer that a reader sees names the ref of a point or of a page (such as P3 or W2): "
    + "refs stand only in rests_on, and a text says in plain words what a point says.",
  // What a path settles, item by item (packages/story path-settles.ts PATH_SETTLES_REPLY_ISSUES).
  PATH_SETTLES_POINT_NAMED_TWICE: "The earlier answer names the same point both in the rests_on of an item and in not_taken: name it "
    + "in one of them only.",
  PATH_SETTLES_PATH_UNKNOWN: "The earlier answer names a path that is not in other_paths: copy the id from other_paths, or write null.",
  PATH_SETTLES_NOTHING_SETTLED_PAIRING: "nothing_settled is null when items has an entry, and one line when items is empty.",
  PATH_SETTLES_OTHER_WITHOUT_DISPUTE: "The earlier answer gives other for an item whose disputed is false: write null there, or set "
    + "disputed to true.",
  PATH_SETTLES_REF_UNKNOWN: "The earlier answer names, for an item or in not_taken, something that is not the ref of a point it may "
    + "name: copy the refs exactly from the points the material gives.",
  PATH_SETTLES_REF_IN_TEXT: "A text of the earlier answer that a reader sees names a ref of the material (such as P3 or W2): refs stand "
    + "only in the members made for them, and a text says in plain words what a point says.",
  // A dig's rewrite and a climb's (packages/story path-rewrite.ts PATH_REWRITE_REPLY_ISSUES).
  PATH_REWRITE_NO_SENTENCE_RESTS_ON_THE_MATERIAL: "No sentence of the earlier answer's what_changed rests only on refs the material "
    + "gives: each sentence's rests_on names at least one point ref given in path or dig_paths, and nothing else.",
  PATH_REWRITE_VIEW_PRESENCE: "The earlier answer's view does not match the picks: view is an object exactly when a pick is marked "
    + "PERSON_EDITED or PERSON_OWN_VIEW, and null otherwise.",
  PATH_REWRITE_DIG_PATHS_INVALID: "The earlier answer's dig_paths does not give exactly one entry for each path in the material's "
    + "dig_paths, in that order, each with that path's ref as its position_ref.",
  PATH_REWRITE_REF_IN_PROSE: "A text of the earlier answer that a reader sees names a ref of the material (such as P1 or D2): refs "
    + "stand only in rests_on and position_ref, and a text says in plain words what a point says.",
  PATH_REWRITE_NEW_PATH_SET_ASIDE: "The earlier answer gives a new path the fate SET_ASIDE: the dig weighed this path, so its fate is "
    + "HELD_UP, PARTLY_HELD or FELL.",
  // The final report, the public report and the main answer's update (packages/story investigation-report.ts REPORT_REPLY_ISSUES).
  INVESTIGATION_REPORT_REF_NOT_IN_THE_MATERIAL: "The earlier answer's rests_on lists a ref that the material does not give.",
  INVESTIGATION_REPORT_CARD_INVALID: "The earlier answer's how_it_went does not name each card at most once, each one the material "
    + "gives, in the order the material gives them.",
  INVESTIGATION_REPORT_ASK_NAMES_NOTHING_ON_THE_LIST: "The earlier answer's ask_for names nothing on the list of debates it may ask for.",
  INVESTIGATION_REPORT_ASK_NOT_ALLOWED_NOW: "The earlier answer asks for more debates (ask_for), but this answer may not ask: ask_for "
    + "must be empty in this answer.",
  INVESTIGATION_REPORT_REF_IN_PROSE: "A text of the earlier answer that a reader sees names a ref of the material (such as G1, A2, P5 "
    + "or W3): refs stand only in the members that cite them, and a text says in plain words what they say.",
  REPORT_STORY_WOULD_CHANGE_IS_A_DUG_CARD: "The earlier answer's what_would_change names again a point that a follow-up debate already "
    + "looked into, instead of what is still open now.",
  // The comparing judges (packages/judgement comparing-judges.ts) and a point's investigation (investigation.ts).
  COMPARING_JUDGE_UNKNOWN_LETTER: "The earlier answer names a letter that is not one of the answers shown.",
  COMPARING_JUDGE_GROUPS_INVALID: "The earlier answer's same_as has a group that does not hold at least two different letters, or puts "
    + "one letter in two groups.",
  POINT_INVESTIGATION_BASIS_MISMATCH: "The earlier answer's basis does not match what it found: basis is none exactly when found is empty.",
  // The web step (packages/judgement web-prompts.ts, apps/runner's readers and page choice).
  WEB_REPLY_UNKNOWN_ID: "The earlier answer names an id that was not shown.",
  WEB_REPLY_IDS_INCOMPLETE: "The earlier answer does not give every id that was shown, each exactly once.",
  WEB_REPLY_SEARCHES_INVALID: "An entry of the earlier answer does not keep the search rule: with needs_search true it gives a pace and "
    + "the stated number of searches, one for each side, and the search for and the search against are different words even with "
    + "dates, instruction words and letter case set aside; with needs_search false it gives a reason, no pace and no search.",
  WEB_REPLY_COUNTRY_INVALID: "The earlier answer names a country other than the one the material gives.",
  WEB_PREPICK_IDS_UNKNOWN: "The earlier answer names no page id that was shown.",
  // Pre-flight PF-A32: the map's content codes (packages/map/src/replies.ts), which a routed patch carries as its code.
  MAP_WRONG_LANGUAGE: "Part of the earlier answer was written in a different language from the question.",
  MAP_ANSWER_NAMES_FIELD: "The earlier answer's statement names a field of the answer form or an internal item id instead of speaking about the question, which a reader cannot use.",
  MAP_ANSWER_NO_WORDS: "The earlier answer's statement has no words in it, only signs.",
  MAP_UNKNOWN_ITEM_ID: "The earlier answer lists an item id that is not in the material.",
  MAP_UNKNOWN_KEY_POINT_ID: "The earlier answer cites a key point id that is not in the material.",
  MAP_UNKNOWN_RIVAL: "The earlier answer names as its strongest rival an answer that is not one of its other answers.",
  MAP_ANGLE_ID_REUSED: "The earlier answer gives the same angle_id to two angles.",
  MAP_ANGLE_KINDS_WRONG: "The earlier answer's angles do not have the kinds the answer form asks for: one angle of each fixed kind, "
    + "and the stated number of SPECIFIC angles.",
  MAP_GROUP_ID_REUSED: "The earlier answer gives the same group id to two groups.",
  MAP_ITEM_ID_REUSED: "The earlier answer places one item id in two groups: each item goes in one group only.",
  MAP_MERGE_EMPTY: "The earlier answer places no item in any group, though the material gives items to place.",
  MAP_ANSWER_ID_REUSED: "The earlier answer gives the same answer_id to two answers.",
  MAP_KEY_POINT_REPEATED: "The earlier answer lists the same key point twice for one answer (its for and against lists together).",
  MAP_ANSWER_DUPLICATE: "The earlier answer gives two answers the same statement.",
  // R3: the engine-2 map's five
  // OWNER WORDING — approve before switch-on (W10).
  MAP_ID_FORM: "The earlier answer gives an id the form does not allow: an id is 1 to 24 characters, lowercase letters, digits and hyphens.",
  MAP_CHECK_UNKNOWN_ID: "The earlier answer checks an answer id that was not shown.",
  MAP_CHECK_ID_REPEATED: "The earlier answer checks the same answer id more than once.",
  MAP_CHECK_ID_MISSING: "The earlier answer leaves out an answer that was shown, so not every answer was checked.",
  MAP_CHECK_REASON_MISSING: "The earlier answer says an answer fails a check but gives no reason for it.",
  // The step before Start (packages/map start-replies.ts).
  START_LIST_EMPTY: "The earlier answer's paths list is empty: the answer form asks for at least one path.",
  START_MERGE_EMPTY: "The earlier answer places no suggestion: its paths list is empty and it names no repeat.",
  START_COMBINE_TEXT_UNUSABLE: "The earlier answer's title or question has no readable words in it.",
  START_COMBINE_RESTATES_MAIN_QUESTION: "The earlier answer's title or question says the main question again instead of naming this "
    + "path's own question.",
  START_FIT_UNKNOWN_KEY: "The earlier answer's fits names a key that was not shown.",
  DEFAULT: "The earlier answer did not meet the answer form at the listed place."
});
type ContentFollowUpCode = keyof typeof CONTENT_FOLLOW_UP_SENTENCES;
const SENTENCES: ReadonlySet<string> = new Set(Object.values(CONTENT_FOLLOW_UP_SENTENCES));
// Sentences never selected by a code (a class, the fallback, or the full re-ask names them).
const CLASS_ONLY: ReadonlySet<string> = new Set(["EMPTY", "CUT_OFF", "DEFAULT", "STRUCTURE_UNREAD"]);

/** The sentence for a refusal: the class's own for EMPTY and CUT_OFF, else the code's, else DEFAULT. */
export function contentFollowUpSentence(code: string, failureClass?: ReplyFailureClass): string {
  if (failureClass === "EMPTY" || failureClass === "CUT_OFF") return CONTENT_FOLLOW_UP_SENTENCES[failureClass];
  return Object.hasOwn(CONTENT_FOLLOW_UP_SENTENCES, code) && !CLASS_ONLY.has(code)
    ? CONTENT_FOLLOW_UP_SENTENCES[code as ContentFollowUpCode]
    : CONTENT_FOLLOW_UP_SENTENCES.DEFAULT;
}

/** Whether a code has a sentence of its own (not the DEFAULT fallback, nor a class's). */
export function contentFollowUpSentenceIsOwn(code: string): boolean {
  return Object.hasOwn(CONTENT_FOLLOW_UP_SENTENCES, code) && !CLASS_ONLY.has(code);
}

/** True only for one of the sentences above, byte for byte (the door's check). */
export function isContentFollowUpSentence(text: string): boolean {
  return SENTENCES.has(text);
}

/** The most sentences one reason carries: one per rule broken, as many as a patch names places at most. */
export const CONTENT_FOLLOW_UP_REASON_MAX_SENTENCES = 8 as const;
/** Between two sentences of one reason. */
const REASON_SEPARATOR = "\n";

/**
 * The plain-word reason for a refusal whose issues name `codes`, in the issues' order: the sentence of each rule broken
 * (`contentFollowUpSentence`), each once, one per line, at most eight; the class's own sentence for EMPTY and CUT_OFF; DEFAULT
 * for no code at all. A reply that broke two rules is told both.
 */
export function contentFollowUpReason(codes: readonly string[], failureClass?: ReplyFailureClass): string {
  if (failureClass === "EMPTY" || failureClass === "CUT_OFF") return CONTENT_FOLLOW_UP_SENTENCES[failureClass];
  const sentences = [...new Set(codes.map((code) => contentFollowUpSentence(code, failureClass)))];
  // DEFAULT says nothing a named rule does not: it stands only when no code names a rule.
  const named = sentences.length > 1 ? sentences.filter((sentence) => sentence !== CONTENT_FOLLOW_UP_SENTENCES.DEFAULT) : sentences;
  return (named.length === 0 ? [CONTENT_FOLLOW_UP_SENTENCES.DEFAULT] : named).slice(0, CONTENT_FOLLOW_UP_REASON_MAX_SENTENCES).join(REASON_SEPARATOR);
}

/**
 * True only for a reason `contentFollowUpReason` could write: one to eight of the sentences above, each byte for byte, each
 * once, one per line (the door's check of every `machine_rejection_reason`).
 */
export function isContentFollowUpReason(text: string): boolean {
  if (typeof text !== "string") return false;
  const lines = text.split(REASON_SEPARATOR);
  return lines.length >= 1 && lines.length <= CONTENT_FOLLOW_UP_REASON_MAX_SENTENCES && new Set(lines).size === lines.length
    && lines.every((line) => SENTENCES.has(line));
}

/** A step's own content code, as its checks write it in an issue's `message` (zod's own messages are prose). */
const STEP_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;

/**
 * The code of each issue of a refusal, in order: an issue's own content code (its `message`, the way every step's check writes
 * it), else SCHEMA_FAILED (the schema library's own prose message). Empty for any refusal that is not a JSON list of issues (a
 * parse error, the judge family's `code@path` list): its follow-up names the refusal's status alone, as before.
 */
export function refusalIssueCodes(parseError: string): readonly string[] {
  let issues: unknown;
  try {
    issues = JSON.parse(parseError);
  } catch {
    return Object.freeze([]);
  }
  if (!Array.isArray(issues)) return Object.freeze([]);
  return Object.freeze(issues.map((issue) => {
    const message = typeof issue === "object" && issue !== null ? (issue as { message?: unknown }).message : undefined;
    return typeof message === "string" && STEP_CODE.test(message) ? message : "SCHEMA_FAILED";
  }));
}

/**
 * A refusal's reason: every rule its issues name (`contentFollowUpReason`), or, for a refusal that names no issue in that form,
 * the sentence of the code its block carries (`code`).
 */
export function contentFollowUpReasonOf(parseError: string, code: string, failureClass?: ReplyFailureClass): string {
  const codes = refusalIssueCodes(parseError);
  return codes.length === 0 ? contentFollowUpSentence(code, failureClass) : contentFollowUpReason(codes, failureClass);
}
