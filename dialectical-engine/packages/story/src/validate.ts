import { z } from "zod";
import { STORY_BODY_LIMITS, StoryBodySchema, type StoryBody } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import { decodeModelJson, decodedRepairsOf, fixReplyStructure, parsedWithRepairs, type ContentClassification,
  type ModelJsonRepair, type ModelReplyFacts, type ReplyFixerOptions } from "@debateai/providers";
import { STORY_CHECKER_RUNAWAY_LIMITS } from "./contracts.js";

/**
 * THE DETERMINISTIC CHECKS (spec §5.3), run as each story call's content
 * classifier, so a failure is repaired INSIDE the call's own attempts exactly
 * as the synthesizer's schema repairs are.
 *
 * A failure is reported the way zod reports one: `SCHEMA_FAILED` with a JSON
 * array of issues whose `path` is the machine address of the bad member and
 * whose `message` is a code. `schemaFailureLocator` reads only the status and
 * the path, so the repair packet carries a code and a path and never a byte of
 * what the model wrote.
 *
 * The story's TEXT is not inspected for markup: it is plain-text data, and the
 * site and the PDF never render it as anything else. It is inspected for
 * control and bidirectional-override characters, which can hide or reorder
 * what a reader sees however the text is rendered. The texts the site shows
 * (the short version's, the confidence sentence among them, and the reviewer's
 * note) are also refused a point number: the owner's and the public page have
 * no appendix to look one up in. And no text may print a score or a threshold
 * of the material, or one of its code tokens (spec §14.1): the story speaks to
 * the person about their question, never in the engine's numbers or codes.
 */

/** What the material offers a story to cite. Built by `buildStoryMaterial`. */
export interface StoryMaterialIndex {
  readonly nodeIds: ReadonlySet<string>;
  readonly positionIds: ReadonlySet<string>;
  /** The same references as `positionIds`, strongest first: past `pathCap` positions, only the first `pathCap` may be paths. */
  readonly positionOrder: readonly string[];
  readonly shapeIds: ReadonlySet<string>;
  /** 1 to `STORY_BODY_LIMITS.maxPaths`, so the check and the schema can never disagree. */
  readonly pathCap: number;
  /**
   * Every score and threshold of the material as a story might print it: two
   * decimals, and the value as the material prints it (0.6412, 0.7), each with
   * "." and with "," (0.64, 0,64). A form the question or a claim also states
   * is the person's own figure and is not held. A text holding one as a whole
   * token (no digit on either side, and no percent sign after it) is refused,
   * STORY_TEXT_SCORE_VALUE.
   */
  readonly scoreTexts: ReadonlySet<string>;
  /**
   * The material's code tokens a story may not use (`STORY_ENGINE_TOKENS`),
   * less any the question or a claim itself uses as a whole token: "Open RAN"
   * in the question is the person's word, and the story may repeat it. A text
   * holding one as a whole, case-sensitive token is refused, STORY_TEXT_ENGINE_TOKEN.
   */
  readonly engineTokens: ReadonlySet<string>;
  /**
   * Story v4 (R1d, design decision 2; INTERFACE §5.4): the one shape code chose (`storyShapeOf`). When set, the decoded
   * reply's `shape_id` is set to it before the fixer, the trailing-object test and the schema read the reply (the v4
   * form has no `shape_id`; one the AI writes anyway is overwritten), and the content checks still test it against
   * `shapeIds` (STORY_UNKNOWN_SHAPE). Absent on every v3 index: today's reading.
   */
  readonly fixedShapeId?: string;
  /**
   * Story v5 (V4 start step, Task 51): a path run's story. When set, `short.paths` is read against the person's paths (each
   * once, in their order) and every node_refs entry against the points the material kept (`storyPathsIssues`), in place
   * of the position and citation checks above; the text checks are the same. Absent on every other index: today's reading.
   */
  readonly storyPaths?: Readonly<{ pathIds: readonly string[]; pointRefs: ReadonlySet<string> }>;
}

/**
 * C0 control characters other than tab and line feed, and the bidirectional
 * embedding, override and isolate characters (U+202A–U+202E, U+2066–U+2069):
 * never in a model text a person reads, the story's and the checker's objection.
 * The classifiers take them out of a decoded reply first (`withoutHiddenCharacters`),
 * so the story's texts never reach a rule with one. The checker verdict schemas keep
 * the rule (`checkerRules`) for a verdict read with the schema alone, outside the
 * classifiers: such an objection is still refused.
 */
const STORY_TEXT_FORBIDDEN = /[\u0000-\u0008\u000B-\u001F\u202A-\u202E\u2066-\u2069]/u;
/** Every match of STORY_TEXT_FORBIDDEN, for `withoutHiddenCharacters`. */
const STORY_TEXT_FORBIDDEN_ALL = new RegExp(STORY_TEXT_FORBIDDEN.source, "gu");

/**
 * The decoded reply with every hidden or reordering character (STORY_TEXT_FORBIDDEN) taken out of each of its texts, in code, before
 * any rule reads it (an Arabic or Hebrew quote copied with its direction marks, a stray carriage return or escape character). Every
 * letter the AI wrote stays, and a reader never meets a hidden character. What can change: a direction override or isolate (U+202A to
 * U+202E, U+2066 to U+2069) decides the order in which the characters around it are shown, so without it those characters are shown in
 * the order they were written, which may differ from what the AI's marks would have shown. Refusing the reply for it cost another
 * call. Only texts are changed, never a member's name. The other rules (scores, engine words, point numbers, references) refuse exactly
 * as before.
 */
function withoutHiddenCharacters(value: unknown): unknown {
  if (typeof value === "string") return value.replace(STORY_TEXT_FORBIDDEN_ALL, "");
  if (Array.isArray(value)) return value.map(withoutHiddenCharacters);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Readonly<Record<string, unknown>>).map(([name, member]) => [name, withoutHiddenCharacters(member)]));
  }
  return value;
}

/**
 * A point number (P1, P14) standing as a word of its own. Refused in the texts
 * the site shows without the appendix that numbers the points: the short
 * version's (headline, summary, each path line, the change text) and the
 * reviewer's note's. The long version and every node_refs array may still use
 * them. "P0", "PS" and "MP3" are not point numbers.
 */
const STORY_SHORT_POINT_NUMBER = /\bP[1-9][0-9]*\b/u;

/**
 * What an engine token is: an all-capitals code (SUPPORTED, HELD_UP) or a
 * lowercase key with an underscore (known_by), as code's enums and keys are.
 * A lowercase word on its own ("ran") is never one: it would refuse ordinary
 * text. Anything else is code's mistake.
 */
const STORY_ENGINE_TOKEN_TEXT = /^(?:[A-Z]+(?:_[A-Z]+)*|[a-z]+(?:_[a-z]+)+)$/u;

/**
 * One pattern for the index's engine tokens, each as a whole, case-sensitive
 * token: no letter, digit or underscore right before or after it.
 * Language-independent, and it never refuses an ordinary word: "ran", "fell"
 * and "supported" are not "RAN", "FELL" and "SUPPORTED", and "RANDOM" is not
 * "RAN". The tokens are letters and underscores only (checked on the index),
 * so none needs escaping. Null when there is none to refuse.
 */
function storyEngineTokenPattern(tokens: ReadonlySet<string>): RegExp | null {
  if (tokens.size === 0) return null;
  const alternatives = [...tokens].sort((left, right) => right.length - left.length || (left < right ? -1 : left > right ? 1 : 0));
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}_])`, "u");
}

/** What a score text is: digits, a point or a comma, digits. Anything else is code's mistake. */
const STORY_SCORE_TEXT = /^[0-9]+[.,][0-9]+$/u;

/**
 * One pattern for all the material's score texts, each standing as a whole
 * token: no digit, in any script, right before or right after it. "10,640 lei"
 * therefore never matches 0,64, and "35%" never matches 0.35. A percentage is
 * the debate's own figure, never a score (scores are not percentages), so a
 * match followed by a percent sign, with or without a space, is not refused:
 * "0,35% a month" is an interest rate, whatever the low cut is. Null when the
 * material holds no score at all.
 */
function storyScorePattern(scoreTexts: ReadonlySet<string>): RegExp | null {
  if (scoreTexts.size === 0) return null;
  // Longest first, so the pattern names the whole printed value it found. Each
  // entry is digits and one separator (checked on the index), so the point is
  // the only character to escape; a comma needs none, and the u flag refuses one.
  const alternatives = [...scoreTexts]
    .sort((left, right) => right.length - left.length || (left < right ? -1 : left > right ? 1 : 0))
    .map((text) => text.replace(".", "\\."));
  return new RegExp(`(?<!\\p{Nd})(?:${alternatives.join("|")})(?!\\p{Nd})(?![\\p{Zs}]?%)`, "u");
}

/** The checker's eight criteria, the same object in v3 and v4 (moved out of the v3 schema unchanged, R1d). */
const StoryCheckerCriteriaSchema = z.object({
  faithful_to_material: z.boolean(),
  agrees_with_label: z.boolean(),
  fair_to_losing_paths: z.boolean(),
  no_overstatement: z.boolean(),
  citations_correct: z.boolean(),
  reviewer_note_separate: z.boolean(),
  goal_marked_as_reading: z.boolean(),
  /** Spec §14.1: false whenever the story uses engine vocabulary or talks about the machinery instead of the question. */
  speaks_to_the_person: z.boolean()
}).strict();

/**
 * The three rules every checker verdict keeps, v3 and v4 alike (one helper both refines call, Task 12 review Important 1):
 * satisfied only with every criterion met; no control character in the objection; an objection whenever not satisfied.
 * The v4 refine adds only the misleading rule.
 */
function checkerRules(verdict: Readonly<{ satisfied: boolean; objection: string | null; criteria: Readonly<Record<string, boolean>> }>,
  context: z.RefinementCtx): void {
  if (verdict.satisfied && Object.values(verdict.criteria).some((met) => !met)) {
    context.addIssue({ code: "custom", path: ["satisfied"], message: "STORY_CHECKER_SATISFIED_WITH_UNMET_CRITERION" satisfies StoryReplyCode });
  }
  if (verdict.objection !== null && STORY_TEXT_FORBIDDEN.test(verdict.objection)) {
    context.addIssue({ code: "custom", path: ["objection"], message: "STORY_TEXT_CONTROL_CHARACTER" satisfies StoryReplyCode });
  }
  if (!verdict.satisfied && verdict.objection === null) {
    context.addIssue({ code: "custom", path: ["objection"], message: "STORY_CHECKER_OBJECTION_REQUIRED" satisfies StoryReplyCode });
  }
}

/**
 * The objection's limit is a runaway guard (LG-A, 30,000 characters); the v3 form still asks for at most 4,000.
 */
export const StoryCheckerVerdictSchema = z.object({
  satisfied: z.boolean(),
  objection: z.string().trim().min(1).max(STORY_CHECKER_RUNAWAY_LIMITS.maxObjectionChars).nullable(),
  criteria: StoryCheckerCriteriaSchema
}).strict().superRefine((verdict, context) => checkerRules(verdict, context));

/** v4's one rule more (and v5's): a misleading problem is one the checker names, so it needs satisfied false and an objection. */
function misleadingRule(verdict: Readonly<{ satisfied: boolean; misleading: boolean; objection: string | null }>, context: z.RefinementCtx): void {
  if (verdict.misleading && (verdict.satisfied || verdict.objection === null)) {
    context.addIssue({ code: "custom", path: ["misleading"], message: "STORY_CHECKER_MISLEADING_WITHOUT_OBJECTION" satisfies StoryReplyCode });
  }
}

/**
 * Story v4 (R1d, spec §7.2 item 7; INTERFACE §5.3): the checker also says whether a problem would MISLEAD the person.
 * Only `misleading: true` starts round 2 (loop.ts); `satisfied: false, misleading: false` is a wording note: recorded,
 * never shown to a reader, no reservation. `misleading: true` needs `satisfied: false` and an objection
 * (STORY_CHECKER_MISLEADING_WITHOUT_OBJECTION). v3's three rules hold unchanged; the objection's limit is LG-A's runaway
 * guard, and the v4 form states no number for it.
 */
export const StoryCheckerV4VerdictSchema = z.object({
  satisfied: z.boolean(),
  misleading: z.boolean(),
  objection: z.string().trim().min(1).max(STORY_CHECKER_RUNAWAY_LIMITS.maxObjectionChars).nullable(),
  criteria: StoryCheckerCriteriaSchema
}).strict().superRefine((verdict, context) => {
  checkerRules(verdict, context);
  misleadingRule(verdict, context);
});

/**
 * Story v5 (V4 start step, Task 51): the check's eight criteria on a path run, v4's with the label and the losing paths
 * replaced by the main answer and every path (a path run has no label and no losing paths).
 */
export const STORY_PATHS_CHECK_CRITERIA = Object.freeze([
  "faithful_to_material", "agrees_with_main_answer", "fair_to_every_path", "no_overstatement", "citations_correct",
  "reviewer_note_separate", "goal_marked_as_reading", "speaks_to_the_person"
] as const);

/** The v5 check's verdict: v4's members and rules, with the path run's eight criteria (in `STORY_PATHS_CHECK_CRITERIA`'s order). */
export const StoryPathsCheckVerdictSchema = z.object({
  satisfied: z.boolean(),
  misleading: z.boolean(),
  objection: z.string().trim().min(1).max(STORY_CHECKER_RUNAWAY_LIMITS.maxObjectionChars).nullable(),
  criteria: z.object({
    faithful_to_material: z.boolean(),
    agrees_with_main_answer: z.boolean(),
    fair_to_every_path: z.boolean(),
    no_overstatement: z.boolean(),
    citations_correct: z.boolean(),
    reviewer_note_separate: z.boolean(),
    goal_marked_as_reading: z.boolean(),
    speaks_to_the_person: z.boolean()
  }).strict()
}).strict().superRefine((verdict, context) => {
  checkerRules(verdict, context);
  misleadingRule(verdict, context);
});
export type StoryPathsCheckVerdict = z.infer<typeof StoryPathsCheckVerdictSchema>;

/** The accepted verdict: v3's members, and on a v4 verdict `misleading` too (never on a v3 one). */
export type StoryCheckerVerdict = z.infer<typeof StoryCheckerVerdictSchema> & { readonly misleading?: boolean };

/** The form the checker answered in: v3's, or v4's with `misleading`. */
type StoryCheckerSchema = z.ZodType<StoryCheckerVerdict>;

/**
 * Every content code the story's checks write into a refusal (the story's texts, its paths and citations, and its checker's
 * verdict). Each has its own plain sentence for the follow-up to the same AI (packages/providers content-follow-up.ts), pinned by
 * tests/unit/follow-up-names-the-rule.test.ts.
 */
export const STORY_REPLY_CODES = Object.freeze([
  "STORY_UNKNOWN_NODE_REF", "STORY_UNKNOWN_SHAPE", "STORY_TEXT_CONTROL_CHARACTER", "STORY_TEXT_SCORE_VALUE", "STORY_TEXT_ENGINE_TOKEN",
  "STORY_SHORT_POINT_NUMBER", "STORY_NOT_A_POSITION", "STORY_DUPLICATE_POSITION", "STORY_PATH_NOT_AMONG_STRONGEST", "STORY_POSITION_COVERAGE",
  "STORY_PATHS_PATH_MISSING", "STORY_PATHS_PATH_UNKNOWN", "STORY_PATHS_ORDER", "STORY_PATHS_NODE_REF_UNKNOWN",
  "STORY_CHECKER_SATISFIED_WITH_UNMET_CRITERION", "STORY_CHECKER_OBJECTION_REQUIRED", "STORY_CHECKER_MISLEADING_WITHOUT_OBJECTION"
] as const);
export type StoryReplyCode = typeof STORY_REPLY_CODES[number];

interface StoryIssue {
  readonly code: "custom";
  readonly path: readonly (string | number)[];
  readonly message: StoryReplyCode;
}

/** Enough issues to name the first few problems; the locator reads only the first. */
const STORY_ISSUE_LIMIT = 20;

/**
 * The index is code's, built by `buildStoryMaterial`; a wrong one is a
 * programming error, refused loudly rather than judged as the model's fault.
 */
function assertStoryMaterialIndex(index: StoryMaterialIndex): void {
  if (!Number.isInteger(index.pathCap) || index.pathCap < 1 || index.pathCap > STORY_BODY_LIMITS.maxPaths) {
    throw new TypedDomainError(
      "STORY_PATH_CAP_INVALID",
      `pathCap must be an integer from 1 to ${String(STORY_BODY_LIMITS.maxPaths)}`
    );
  }
  const ordered = new Set(index.positionOrder);
  if (ordered.size !== index.positionOrder.length || ordered.size !== index.positionIds.size
    || index.positionOrder.some((ref) => !index.positionIds.has(ref))) {
    throw new TypedDomainError(
      "STORY_POSITION_ORDER_INVALID",
      "positionOrder must list every position exactly once"
    );
  }
  // An empty or malformed entry would match (or break) every text, refusing every story.
  if ([...index.scoreTexts].some((text) => !STORY_SCORE_TEXT.test(text))) {
    throw new TypedDomainError(
      "STORY_SCORE_TEXTS_INVALID",
      "scoreTexts must hold only printed decimals such as 0.64 or 0,64"
    );
  }
  if ([...index.engineTokens].some((token) => !STORY_ENGINE_TOKEN_TEXT.test(token))) {
    throw new TypedDomainError(
      "STORY_ENGINE_TOKENS_INVALID",
      "engineTokens must hold only code tokens such as SUPPORTED or known_by"
    );
  }
}

/**
 * Story v5 (V4 start step, Task 51): what code refuses in a path run's story. One `short.paths` entry per path, each once, in
 * the person's order: an id that is not one of the paths (unknown, at the entry), a path left out (missing), else any other
 * difference from the order given (order: two entries swapped, one path twice); and every node ref is one of the points the
 * material kept (at the ref). None: an empty list.
 */
export const STORY_PATHS_ISSUES = Object.freeze({
  missing: "STORY_PATHS_PATH_MISSING",
  unknown: "STORY_PATHS_PATH_UNKNOWN",
  order: "STORY_PATHS_ORDER",
  nodeRef: "STORY_PATHS_NODE_REF_UNKNOWN"
} as const);

export function storyPathsIssues(body: StoryBody, pathIds: readonly string[], pointRefs: ReadonlySet<string>): readonly StoryIssue[] {
  const issues: StoryIssue[] = [];
  const issue = (path: readonly (string | number)[], message: StoryReplyCode): void => {
    issues.push(Object.freeze({ code: "custom", path: Object.freeze([...path]), message }));
  };
  const known = new Set(pathIds);
  const given = body.short.paths.map((path) => path.position_ref);
  given.forEach((ref, position) => {
    if (!known.has(ref)) issue(["short", "paths", position, "position_ref"], STORY_PATHS_ISSUES.unknown);
  });
  const unknown = issues.length > 0;
  if (pathIds.some((id) => !given.includes(id))) {
    issue(["short", "paths"], STORY_PATHS_ISSUES.missing);
  } else if (!unknown && (given.length !== pathIds.length || given.some((ref, position) => ref !== pathIds[position]))) {
    issue(["short", "paths"], STORY_PATHS_ISSUES.order);
  }
  const citations = (refs: readonly string[], at: readonly (string | number)[]): void => {
    refs.forEach((ref, position) => {
      if (!pointRefs.has(ref)) issue([...at, "node_refs", position], STORY_PATHS_ISSUES.nodeRef);
    });
  };
  body.short.paths.forEach((path, position) => citations(path.node_refs, ["short", "paths", position]));
  citations(body.short.change.node_refs, ["short", "change"]);
  body.why.reasons.forEach((reason, reasonIndex) => citations(reason.node_refs, ["why", "reasons", reasonIndex]));
  body.long.sections.forEach((section, sectionIndex) => section.paragraphs.forEach((paragraph, paragraphIndex) =>
    citations(paragraph.node_refs, ["long", "sections", sectionIndex, "paragraphs", paragraphIndex])));
  if (body.reviewer_note !== null) citations(body.reviewer_note.node_refs, ["reviewer_note"]);
  return Object.freeze(issues);
}

function storyContentIssues(body: StoryBody, index: StoryMaterialIndex): readonly StoryIssue[] {
  const issues: StoryIssue[] = [];
  const issue = (path: readonly (string | number)[], message: StoryReplyCode): void => {
    issues.push(Object.freeze({ code: "custom", path: Object.freeze([...path]), message }));
  };
  // Story v5 (Task 51): a path run's paths and citations are `storyPathsIssues`'s, below; the text checks stay these.
  const storyPaths = index.storyPaths;
  const scores = storyScorePattern(index.scoreTexts);
  const engineTokens = storyEngineTokenPattern(index.engineTokens);
  /** Every text a person reads: none of the material's scores, none of its codes (hidden characters were taken out before). */
  const text = (value: string, at: readonly (string | number)[]): void => {
    if (scores !== null && scores.test(value)) issue(at, "STORY_TEXT_SCORE_VALUE");
    if (engineTokens !== null && engineTokens.test(value)) issue(at, "STORY_TEXT_ENGINE_TOKEN");
  };
  /** A text the site shows: checked like every text, and refused a point number. */
  const siteText = (value: string, at: readonly (string | number)[]): void => {
    text(value, at);
    if (STORY_SHORT_POINT_NUMBER.test(value)) issue(at, "STORY_SHORT_POINT_NUMBER");
  };
  const citations = (refs: readonly string[], at: readonly (string | number)[]): void => {
    if (storyPaths !== undefined) return;
    refs.forEach((ref, position) => {
      if (!index.nodeIds.has(ref)) issue([...at, "node_refs", position], "STORY_UNKNOWN_NODE_REF");
    });
  };

  if (!index.shapeIds.has(body.shape_id)) issue(["shape_id"], "STORY_UNKNOWN_SHAPE");
  siteText(body.short.headline, ["short", "headline"]);
  siteText(body.short.summary, ["short", "summary"]);
  siteText(body.short.confidence, ["short", "confidence"]);

  // Past the cap, only the strongest positions may be paths. Under it, every position is among them.
  const strongest = new Set(index.positionOrder.slice(0, index.pathCap));
  const covered = new Set<string>();
  let pathsWellFormed = true;
  body.short.paths.forEach((path, position) => {
    if (storyPaths !== undefined) {
      siteText(path.line, ["short", "paths", position, "line"]);
      return;
    }
    if (!index.positionIds.has(path.position_ref)) {
      pathsWellFormed = false;
      issue(["short", "paths", position, "position_ref"], "STORY_NOT_A_POSITION");
    } else if (covered.has(path.position_ref)) {
      pathsWellFormed = false;
      issue(["short", "paths", position, "position_ref"], "STORY_DUPLICATE_POSITION");
    } else if (!strongest.has(path.position_ref)) {
      pathsWellFormed = false;
      issue(["short", "paths", position, "position_ref"], "STORY_PATH_NOT_AMONG_STRONGEST");
    }
    covered.add(path.position_ref);
    siteText(path.line, ["short", "paths", position, "line"]);
    citations(path.node_refs, ["short", "paths", position]);
  });
  // Every position once while they fit under the cap; exactly the cap beyond it.
  const expected = Math.min(index.positionIds.size, index.pathCap);
  if (storyPaths === undefined && pathsWellFormed && body.short.paths.length !== expected) {
    issue(["short", "paths"], "STORY_POSITION_COVERAGE");
  }

  siteText(body.short.change.text, ["short", "change", "text"]);
  citations(body.short.change.node_refs, ["short", "change"]);
  // The reasons are printed only in the full report, beside its appendix: a point number may stand in them.
  body.why.reasons.forEach((reason, reasonIndex) => {
    text(reason.text, ["why", "reasons", reasonIndex, "text"]);
    citations(reason.node_refs, ["why", "reasons", reasonIndex]);
  });
  body.long.sections.forEach((section, sectionIndex) => {
    text(section.title, ["long", "sections", sectionIndex, "title"]);
    section.paragraphs.forEach((paragraph, paragraphIndex) => {
      const at = ["long", "sections", sectionIndex, "paragraphs", paragraphIndex] as const;
      text(paragraph.text, [...at, "text"]);
      citations(paragraph.node_refs, at);
    });
  });
  if (body.reviewer_note !== null) {
    siteText(body.reviewer_note.text, ["reviewer_note", "text"]);
    citations(body.reviewer_note.node_refs, ["reviewer_note"]);
  }
  if (storyPaths !== undefined) issues.push(...storyPathsIssues(body, storyPaths.pathIds, storyPaths.pointRefs));
  return issues.slice(0, STORY_ISSUE_LIMIT);
}

/**
 * Story format robustness (2026-10-12): both story sites read the model's answer with the providers' tolerant
 * decode (`decodeModelJson`): strict JSON, else one fence's body, else the outermost object with prose around
 * it, else straight quotes inside text values escaped, else, only for a reply that finished normally, the
 * brackets still open at the very end closed. Never anything else, and never a reply cut off at its token
 * ceiling. Whatever it returns still goes through the full schema and content checks below, and the stored
 * artifact stays the vendor's own bytes. `reply` is how the call ended, as the gateway saw it; without it the
 * ending is unknown and the last repair is not made.
 *
 * R15 practice debate (2026-10-13): both sites also ask for the decode's last resort, TRAILING_OBJECT (a reply that
 * finished normally, wrote its reasoning out as prose, and ENDS with one complete object, bare or in its one code
 * fence), and accept it only when that object passes the site's full checks (schema, and for the story its content
 * checks too): otherwise the reply stays the PARSE_FAILED it was, so the repair never turns a refused reply into a
 * differently refused one. It comes after every other repair, so no reply those read is read differently.
 *
 * A PARSED classification names every repair the decode and the fixer made (`parsedWithRepairs`).
 */

type StoryDecision =
  | { readonly classification: ContentClassification; readonly body: StoryBody }
  | { readonly classification: ContentClassification; readonly body: null };

/**
 * Reply language (2026-10-12): every text of the story a reader meets, checked against the question's language
 * (`replyLanguageCheck`) after every other check passed. References, fates and the shape id are not prose.
 */
export const STORY_BODY_PROSE = Object.freeze([
  "short.headline", "short.summary", "short.confidence", "short.paths.*.line", "short.change.text",
  "why.reasons.*.text", "long.sections.*.title", "long.sections.*.paragraphs.*.text", "reviewer_note.text"
] as const);
/** The checker's objection: the storyteller's next material, and the reservation a reader may see. */
export const STORY_CHECKER_PROSE = Object.freeze(["objection"] as const);

/** A step's language check (`replyLanguageCheck`): the issues of an accepted object, empty when it is fine. */
export type StoryLanguageCheck = (value: unknown) => readonly unknown[];

/**
 * LG-A Task 7 review (L31): every text name of the story and its check holds words a reader meets, so a stray text under
 * such a name is kept (the reply goes on to the structure-repair call), never dropped. Unknown names are still dropped.
 */
export const STORY_FIXER_OPTIONS: ReplyFixerOptions = Object.freeze({ keepDeclaredTexts: true });

type StoryRead<T> = Readonly<{ ok: true; value: T; repairs: readonly ModelJsonRepair[] }> | Readonly<{ ok: false; message: string }>;

/**
 * LG-A (spec 2026-10-15, L15, L31): one reading for both paths (the main one and the trailing-object check): the schema;
 * when it refuses, the reply fixer, then the schema again. The words of every text stay the storyteller's own.
 */
function readStoryBody(value: unknown): StoryRead<StoryBody> {
  const parsed = StoryBodySchema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data, repairs: [] };
  const fixed = fixReplyStructure(value, StoryBodySchema, STORY_FIXER_OPTIONS);
  const refixed = fixed === null ? null : StoryBodySchema.safeParse(fixed.value);
  return refixed !== null && refixed.success ? { ok: true, value: refixed.data, repairs: fixed!.repairs } : { ok: false, message: parsed.error.message };
}

function readCheckerVerdict<T>(value: unknown, schema: z.ZodType<T>): StoryRead<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data, repairs: [] };
  const fixed = fixReplyStructure(value, schema, STORY_FIXER_OPTIONS);
  const refixed = fixed === null ? null : schema.safeParse(fixed.value);
  return refixed !== null && refixed.success ? { ok: true, value: refixed.data, repairs: fixed!.repairs } : { ok: false, message: parsed.error.message };
}

/**
 * Story v4 (R1d, design decision 2): the decoded reply with code's shape. With `index.fixedShapeId`, a plain object gets
 * `shape_id` set to it (the AI's own, if any, overwritten), so the fixer, the trailing-object test and the schema all
 * read code's shape. Anything else, and every reply read against a v3 index, passes through untouched.
 */
function withFixedShape(value: unknown, index: StoryMaterialIndex): unknown {
  // Only the top-level member is set: a shape_id the AI nested inside another member is left there, and the strict
  // schema refuses it as an extra key (Task 12 review Minor 1).
  if (index.fixedShapeId === undefined || typeof value !== "object" || value === null || Array.isArray(value)) return value;
  return { ...(value as Readonly<Record<string, unknown>>), shape_id: index.fixedShapeId };
}

function decideStory(content: string, index: StoryMaterialIndex, reply: ModelReplyFacts | undefined,
  inQuestionLanguage: StoryLanguageCheck | undefined): StoryDecision {
  assertStoryMaterialIndex(index);
  const decoded = decodeModelJson(content, reply, { trailingObjectAccepted: (value) => {
    const candidate = readStoryBody(withFixedShape(withoutHiddenCharacters(value), index));
    return candidate.ok && storyContentIssues(candidate.value, index).length === 0;
  } });
  if (!decoded.ok) return { classification: { parseStatus: "PARSE_FAILED", parseError: decoded.error }, body: null };
  const read = readStoryBody(withFixedShape(withoutHiddenCharacters(decoded.value), index));
  if (!read.ok) return { classification: { parseStatus: "SCHEMA_FAILED", parseError: read.message }, body: null };
  const contentIssues = storyContentIssues(read.value, index);
  const issues = contentIssues.length === 0 ? inQuestionLanguage?.(read.value) ?? [] : contentIssues;
  return issues.length === 0
    ? { classification: parsedWithRepairs([...decodedRepairsOf(decoded), ...read.repairs]), body: read.value }
    : { classification: { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) }, body: null };
}

/**
 * The storyteller's content classifier: the JSON form, then the text
 * characters and score values, every reference and the coverage. Throws
 * `STORY_PATH_CAP_INVALID`, `STORY_POSITION_ORDER_INVALID`,
 * `STORY_SCORE_TEXTS_INVALID` or `STORY_ENGINE_TOKENS_INVALID` for an index
 * code built wrongly.
 */
export function classifyStoryContent(content: string, index: StoryMaterialIndex, reply?: ModelReplyFacts,
  inQuestionLanguage?: StoryLanguageCheck): ContentClassification {
  return decideStory(content, index, reply, inQuestionLanguage).classification;
}

/**
 * The accepted story, decoded exactly as the classifier decoded it (pass the same `reply`). Throws
 * `STORY_CONTENT_INVALID` for content the classifier refuses.
 */
export function parseStoryBody(content: string, index: StoryMaterialIndex, reply?: ModelReplyFacts): StoryBody {
  const decided = decideStory(content, index, reply, undefined);
  if (decided.body === null) {
    throw new TypedDomainError("STORY_CONTENT_INVALID", decided.classification.parseStatus);
  }
  return decided.body;
}

function decideChecker<T>(content: string, reply: ModelReplyFacts | undefined, inQuestionLanguage: StoryLanguageCheck | undefined,
  schema: z.ZodType<T>): { readonly classification: ContentClassification; readonly verdict: T | null } {
  const decoded = decodeModelJson(content, reply, { trailingObjectAccepted: (value) => readCheckerVerdict(withoutHiddenCharacters(value), schema).ok });
  if (!decoded.ok) return { classification: { parseStatus: "PARSE_FAILED", parseError: decoded.error }, verdict: null };
  const read = readCheckerVerdict(withoutHiddenCharacters(decoded.value), schema);
  if (!read.ok) return { classification: { parseStatus: "SCHEMA_FAILED", parseError: read.message }, verdict: null };
  const issues = inQuestionLanguage?.(read.value) ?? [];
  return issues.length === 0
    ? { classification: parsedWithRepairs([...decodedRepairsOf(decoded), ...read.repairs]), verdict: read.value }
    : { classification: { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) }, verdict: null };
}

/**
 * The checker's content classifier; `inQuestionLanguage` is its language check (`STORY_CHECKER_PROSE`). `v4` (R1d):
 * read the v4 form, with `misleading`.
 */
export function classifyCheckerContent(content: string, reply?: ModelReplyFacts, inQuestionLanguage?: StoryLanguageCheck,
  v4?: boolean): ContentClassification {
  return decideChecker(content, reply, inQuestionLanguage, checkerSchemaOf(v4 === true)).classification;
}

/** Story v4 (R1d): the v4 form adds `misleading`; a v3 reply is read exactly as before. */
function checkerSchemaOf(v4: boolean): StoryCheckerSchema {
  return v4 ? StoryCheckerV4VerdictSchema : StoryCheckerVerdictSchema;
}

/**
 * The accepted checker verdict, decoded exactly as the classifier decoded it (pass the same `reply` and `v4`).
 * Throws `STORY_CHECKER_CONTENT_INVALID` for refused content.
 */
export function parseCheckerVerdict(content: string, reply?: ModelReplyFacts, v4?: boolean): StoryCheckerVerdict {
  const decided = decideChecker(content, reply, undefined, checkerSchemaOf(v4 === true));
  if (decided.verdict === null) {
    throw new TypedDomainError("STORY_CHECKER_CONTENT_INVALID", decided.classification.parseStatus);
  }
  return decided.verdict;
}

/** Story v5 (Task 51): the path run's check, read as v4's is, with its own criteria (`StoryPathsCheckVerdictSchema`). */
export function classifyStoryPathsCheckContent(content: string, reply?: ModelReplyFacts,
  inQuestionLanguage?: StoryLanguageCheck): ContentClassification {
  return decideChecker(content, reply, inQuestionLanguage, StoryPathsCheckVerdictSchema).classification;
}

/** The accepted v5 verdict, decoded exactly as its classifier decoded it. Throws `STORY_CHECKER_CONTENT_INVALID` for refused content. */
export function parseStoryPathsCheckVerdict(content: string, reply?: ModelReplyFacts): StoryPathsCheckVerdict {
  const decided = decideChecker(content, reply, undefined, StoryPathsCheckVerdictSchema);
  if (decided.verdict === null) {
    throw new TypedDomainError("STORY_CHECKER_CONTENT_INVALID", decided.classification.parseStatus);
  }
  return decided.verdict;
}
