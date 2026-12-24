import { TRUST_WORDS, type OpenNow, type TrustMark, type TrustWord, type WaitsForAis } from "@debateai/contract";
import type { V4CardResult, V4DigResultView } from "./digResult.js";
import type { PublicAddedFrom } from "./publicPage.js";
import type { OneCompanyAsk } from "./oneCompany.js";
import type {
  AnswerBranchViewpoint,
  AnswerDig,
  BranchState,
  DigSuggestion,
  PathRewrite,
  PathsChangedSince,
  PointOfViewVerdict,
  PurposeAnswer,
  RunPathPointState,
  RunPathStep,
  StartCheck,
  StartPathAuthor,
  StartPaths,
  StoryFate,
  WebOtherPage,
  WebSearchStatus,
  WebSource
} from "@debateai/contract";

/*
 * V4 initial (2026-10-28): the shapes every V4 page shares. V4 is built over today's V3 answer, story and run reads.
 * Owner decisions referenced: R/42 §7 (row D, decided 2026-10-27). Perplexity plan W2-6 (2026-10-30): the answer's
 * optional web fields (sources, each path's search and other pages) ride along; an answer without them reads as before.
 */

/**
 * Row D decision 2: the four trust words, in the order the bar and the panel show them. W4-8: the contract's codes, the
 * ones the server serves a rewritten path's words in.
 */
export { TRUST_WORDS, type TrustWord };
export type TrustCounts = Readonly<Record<TrustWord, number>>;

/**
 * Why a point carries its word, worked out from the second AI's review, how the point is known, the server's checked
 * looked-up flag, how fresh it is and whether its story path fell (lib/v4/trust.ts). Each basis has its own plain line
 * in the v4 catalogue (`basisKey`).
 */
export const TRUST_BASES = [
  /**
   * W2-6 (owner, 30 Oct): "Sure" — the point rests on an extract of a page this debate looked up (the server's
   * `looked_up_checked`), a second AI agreed and it is fresh. Its line is the approved "v4.web.sureBasis".
   */
  "WEB_CHECKED_AND_AGREED",
  /**
   * The point names where it comes from or how it was worked out (LOOKED_UP or RAN) and a second AI agreed, but no page
   * of this debate backs it (a remembered citation, or any debate from before R22): at most "Sure, for the case named".
   */
  "LOOKED_UP_AND_AGREED",
  "ARGUED_AND_AGREED",
  "AGREED_BUT_DATED",
  "DISPUTED",
  "COULD_NOT_CHECK",
  /** Not produced tonight (Decision B: no edge or defeater rule yet); kept so existing key tables stay whole. */
  "ANSWERED",
  /** Decision B (fix wave 1): the position of a story path whose fate is FELL. */
  "FELL"
] as const;
export type TrustBasis = (typeof TRUST_BASES)[number];

/** The catalogue key of a basis's plain line. */
export function basisKey(basis: TrustBasis): string {
  return basis === "WEB_CHECKED_AND_AGREED" ? "v4.web.sureBasis" : `v4.basis.${basis}`;
}

/** One point the debate made (a V3 node), in words only: no scores ever reach a V4 page. */
export type V4Point = Readonly<{
  id: string;
  text: string;
  /** null: no second AI has checked it yet, or the grey `mark` below. Row D decision 6: such points stay out of the word groups and the bar. */
  trust: TrustWord | null;
  /** The grey mark: an AI of the writer's own company checked this point and agreed (`trust` is null). Absent on every other point. */
  mark?: TrustMark;
  /** An AI of the writer's own company checked THIS point, whatever it said of it: its lines name that company, never "a second AI". */
  sameCompany?: true;
  basis: TrustBasis | null;
  /** The second AI's reasons, as written (AI text). */
  reasons: readonly string[];
  /** DIDNT_HOLD: the point that answered it (AI text). */
  answeredBy: string | null;
  /** AGREED_BUT_DATED: the date the point was true as of (ISO). */
  asOf: string | null;
  /**
   * W2-6: the checked extracts the point rests on, quotes cut to 120 characters (page text, with reader 1's line in the
   * site's language). Absent or empty: none (Free, an old debate, a point resting on reasoning).
   */
  sources?: readonly WebSource[];
}>;

/** Row D decision 9: everything on the map is "a question". These are the open ones a person can dig into. */
export const OPEN_QUESTION_KINDS = ["STILL_ARGUED", "OBJECTION", "WOULD_CHANGE"] as const;
export type OpenQuestionKind = (typeof OPEN_QUESTION_KINDS)[number];

export type V4OpenQuestion = Readonly<{
  /** Stable within one answer version: "p:<nodeId>" (a still-argued point), "o:<index>" (an objection), "w" (what would change it). */
  id: string;
  kind: OpenQuestionKind;
  /** AI text: the claim, objection or turning point it starts from. */
  text: string;
  /** The single biggest open question on the map (at most one per map). */
  star: boolean;
  /** The path it hangs under; null when it hangs under the question itself. */
  pathId: string | null;
  /** STILL_ARGUED: who disagreed with the point, or could not tell, is an AI of its writer's own company. Absent: another company's. */
  sameCompany?: true;
  /**
   * The narrower point a dig left open under its path (lib/v4/digResult.ts; its kind is STILL_ARGUED, its id "s:…"): what evidence or
   * argument would settle it (AI text), and `place`, the server's place a dig of it sends ("open:<path ref>"): its brief and its dig are
   * about this point, and the dig lands on its path. Without `place` (a read that does not name it, or an older point under the same
   * path) it is dug through its whole path. It has no pick box and never carries the star. Absent on every other open question.
   */
  stillOpen?: Readonly<{ wouldSettle: string; place?: string }>;
}>;

/**
 * V4 start step, Task 60 (owner answer Q16): who made a chosen path, as its card's tag says it. TOGETHER: the AIs put
 * two viewpoints or more together; COMBINED: the person combined them; EDITED: the person rewrote it; ADDED: the person's
 * own path. An AI's path of one viewpoint has no tag, and there is never a "You picked" mark.
 */
export const V4_PATH_TAGS = ["TOGETHER", "COMBINED", "EDITED", "ADDED"] as const;
export type V4PathTag = (typeof V4_PATH_TAGS)[number];

/**
 * Task 60 (wait-d1, journey-f1): a path still being looked into, as the run read says it: its step line (null before its
 * first step) and its quiet dots, one per point put forward (at most RUN_PATH_LIMITS.pointsShownMax).
 */
export type V4PathProgress = Readonly<{ step: RunPathStep | null; dots: readonly RunPathPointState[] }>;

/**
 * What a path decides and what it settled; `stillOpen`: what it left disputed, each with the other side's version, null when that side gave
 * none (absent when nothing is, or when the server sent no items: lib/v4/pathSettled.ts); `lang`: the language the debate was argued in, when
 * the page knows it (its texts carry it).
 */
export type V4Decides = Readonly<{ question: string; settled: readonly string[]; stillOpen?: readonly Readonly<{ text: string; other: string | null }>[]; lang?: string }>;

/**
 * Task 60: one path the person chose before Start (`Answer.branches`, Task 16), as the map shows it: its menu words, its
 * viewpoints, its state and, once argued, its answer so far (the outcome's line and summary), what changed, the point of
 * view line and the trust word worked out from its points. `progress` only on the run read, while it is being looked into.
 */
export type V4Branch = Readonly<{
  order: number;
  title: string;
  question: string;
  author: StartPathAuthor;
  tag: V4PathTag | null;
  viewpoints: readonly AnswerBranchViewpoint[];
  state: BranchState;
  answerSoFar: string | null;
  summary: string | null;
  whatChanged: readonly string[];
  view: PointOfViewVerdict | null;
  trust: TrustWord | null;
  /** LOOKING on the run read only; null otherwise. */
  progress: V4PathProgress | null;
  /** Its debate has not started: it waits for its turn, so no AI looks into this path yet. */
  waits?: true;
  /**
   * Only in a debate whose answer is the thing the person asked for (the end game): what this path decides, its question, and what it
   * settled and left disputed, one item to a line (on a path a dig has rewritten, only the items the server sends of the newest writing: the
   * first answer's lines are not said again). Absent on every other debate.
   */
  decides?: V4Decides;
}>;

/** Task 60 (wait-d1): a "+ N more to explore" item: a menu path the person did not choose (its id `more-<path_ref>`). */
export type V4MoreItem = Readonly<{ id: string; title: string; question: string; isNew: boolean }>;

/** One path the debate followed (a story path: one answer it weighed and what became of it). */
export type V4Path = Readonly<{
  id: string;
  /** null when nothing says what became of it yet (a chosen path still being looked into); no fate is invented. */
  fate: StoryFate | null;
  /** AI text: the story's one line about this path. */
  line: string;
  points: readonly V4Point[];
  counts: TrustCounts;
  unchecked: number;
  /** How many of its points carry the grey `mark`: in no other count. Absent when none does. */
  sameCompanyAgreed?: number;
  open: readonly V4OpenQuestion[];
  /** W2-6: this path's web search and the other pages it found; absent when the answer says nothing about it. */
  web?: V4PathWeb;
  /**
   * W3-4: the path's dig suggestions (AI text, in the answer's order; lib/v4/suggestions.ts). Absent or empty: none (an
   * answer from before R22, a level-10 dig, whose paths cannot be dug).
   */
  suggestions?: readonly DigSuggestion[];
  /** The AI could not make suggestions for this path this time: the page says so, never "none offered". Absent: it could. */
  suggestionsFailed?: true;
  /**
   * W4-6: the story position (or the dig's own path) this path stands for; `id` adds "#2" to a repeated one. Task 60: on a
   * path debate, the path id (b1..b8), the position everywhere. Task 60 (map-f4): the map draws no stand-in path any more.
   */
  positionRef?: string;
  /** W4-6: what digs did to this path (Answer.path_rewrites); absent when no dig rewrote it or changed anything below it. */
  rewrites?: V4PathRewrites;
  /** The digs of this path that only the writer's own company stands behind, by their runs (lib/v4/sameCompanyDig.ts). Absent when none. */
  sameCompanyDigs?: readonly string[];
  /** Only AIs from one company wrote this path's debate: its own word is never a sure one (lib/v4/trust.ts), and its lines say so plainly. */
  oneCompany?: true;
  /**
   * Owner r2-20 A (3 Nov): the path's one trust word, shown with its bar in place of the outcome tags ("Held up",
   * "Partly held", "Set aside"): the word of the point the path stands for (its position), as the server worked it out
   * for a rewritten path, else as the page places it. null: that point has no word yet. Task 60: a chosen path's word is
   * its answer so far's (worked out from its points), unless a dig's rewrite gave its root one.
   */
  trust?: TrustWord | null;
  /** V4 start step, Task 60: the path the person chose before Start; absent on every R22 debate's path. */
  branch?: V4Branch;
  /**
   * On the owner's map of a public debate: this path a dig added from a card under the main question or from an open point of the answer,
   * as the page shows it: the place dug ("w", "o:<n>", "more-<id>", "op:<32 signs>"), the day it was added, who added it (null: the name
   * went) and the page's summary of it, said under its line on the card. Absent on every other path. On a public page's map also the
   * adding row's reference and the kind of place it was dug from, so the person's private copy can say a path their own private
   * dig added is theirs. `cards`: how many linked cards it was made of.
   */
  added?: Readonly<{ place: string; on: string; by: string | null; summary: string; ref?: string; from?: PublicAddedFrom; cards?: number }>;
  /**
   * On a public page's map: a path debate's path title (chosen before Start), and whether the person wrote it (then never marked as AI
   * text). The owner's map reads it from `branch`; absent on every other path.
   */
  title?: Readonly<{ text: string; theirs: boolean }>;
  /**
   * On a public page's map, where the answer is the thing the person asked for: what this path decides and what it settled, as `V4Branch.decides`
   * says it on the owner's map, and whether the question is the person's own (then never marked as AI text). Absent on every other path.
   */
  decides?: V4Decides & Readonly<{ theirs: boolean }>;
  /**
   * What the newest dig that wrote or added this path gave back (its result word, what it settled, what it left open), shown in place of
   * any fate word. Absent: no dig gave this path a result (a path no dig touched, or one dug before results were kept).
   */
  result?: V4DigResultView;
}>;

/**
 * W4-6 (dig model revision, 5.5): one path's rewrites by digs as the map shows them. `line` and `fate` of the path are
 * already the newest finished rewrite's; `original` keeps what the path said before any dig rewrote it, so each earlier
 * text can be shown ("Show earlier text"). `history` is the contract's, newest last. `changedBelow`: a dig further down
 * changed part of this path (owner Q-D5: marked only, never rewritten).
 */
export type V4PathRewrites = Readonly<{
  original: Readonly<{ line: string; fate: StoryFate | null }>;
  history: readonly PathRewrite[];
  changedBelow: boolean;
}>;

/** W4-6: what became of a path's newest rewrite (the four states of draft 5.5). */
export const REWRITE_STATES = ["REWRITING", "REWRITTEN", "NO_CHANGE", "FAILED"] as const;
export type RewriteState = (typeof REWRITE_STATES)[number];

/** W2-6: one path's web part as the pages show it (never a grade: the contract carries none). */
export type V4PathWeb = Readonly<{ search: WebSearchStatus; otherPages: readonly WebOtherPage[] }>;

/**
 * W2-6: one note for the whole debate when its paths share it: FREE (Free never searches: "Not checked on the web; paid
 * plans look things up."), FAILED (the search failed: the debate went on without the web) or SWITCHED_OFF.
 */
export const WEB_NOTES = ["FREE", "FAILED", "SWITCHED_OFF"] as const;
export type V4WebNote = (typeof WEB_NOTES)[number];

export type V4Section = Readonly<{ title: string; paragraphs: readonly string[] }>;

/** Everything the map, the panel and the report show for one served answer. */
export type V4Map = Readonly<{
  runId: string;
  answerId: string;
  answerVersion: number;
  question: string;
  headline: string | null;
  summary: string | null;
  confidence: string | null;
  why: readonly string[];
  sections: readonly V4Section[];
  paths: readonly V4Path[];
  /** Every point once, in the answer's order (the question's own panel groups them all). */
  points: readonly V4Point[];
  /** Open questions that hang under the question itself (objections still standing, what would change the answer). */
  open: readonly V4OpenQuestion[];
  counts: TrustCounts;
  unchecked: number;
  /** How many of its points carry the grey `mark`: in no other count. Absent when none does. */
  sameCompanyAgreed?: number;
  wouldChange: string | null;
  /**
   * R2DIG-4 / R2REG-2: the other text of the open question "w" — the answer's raw reversal_point without node ids —
   * when the story's change text is the one shown (`wouldChange`); null otherwise. A dig sent before the story was
   * ready names this text, so it is still placed under "w" once the story arrives. AI text.
   */
  wouldChangeAlt: string | null;
  objections: readonly string[];
  /** W4-6: NONE on a dig's own map: a dig keeps its points and its answer text and writes no story (owner Q-D13). */
  storyState: "READY" | "WRITING" | "UNAVAILABLE" | "NONE";
  /**
   * Late, not lost (0242): the short answer's writers all failed on our side and the site keeps trying (RETRYING), or after a day
   * the team is looking into it (WITH_THE_TEAM). The page says so in calm words, never as an error, whether or not it still waits.
   * Absent: not late.
   */
  storyLate?: "RETRYING" | "WITH_THE_TEAM";
  /**
   * DATA-2: the whole composed answer (V3's toStoryView fallback), set only when there is no ready story body, so the
   * page still has the answer to show while the story is missing or being written. AI text.
   */
  fallbackText: string | null;
  /** RULES-1: the story is READY_WITH_RESERVATION with a body (parts of the summary could not be double-checked). */
  reservation: boolean;
  /** Only on such a story served not checked: its checker could never be asked. The page says so in place of the reservation line. */
  notChecked?: true;
  /** W2-6: the debate's web note (above); null or absent when there is none (it searched, or an answer from before R22). */
  webNote?: V4WebNote | null;
  /**
   * W3-4: this debate's dig level from its answer (`Answer.dig.level`, 1 to DIG_LEVEL_MAX); null or absent when the
   * answer does not say (a first debate, or a dig from before R22). Never the debate's own argument bound.
   */
  digLevel?: number | null;
  /**
   * W4-6: "Paths changed since the answer was written" (or since report version n), as the answer says it; null or
   * absent when the answer says nothing (no dig has rewritten any of its paths, or an answer from before R22).
   */
  changedSince?: PathsChangedSince | null;
  /** W4-6: on a dig's own map, what it dug and its rewrite of the path it came from (`Answer.dig`); null otherwise. */
  dig?: AnswerDig | null;
  /**
   * V4 start step, Task 60 (wait-d1, map-d2): "RUN" on the map drawn from the run read while a path debate runs, or from the
   * person's paths during Start's 10 s (answer Q11); absent on a served answer's map.
   */
  phase?: "RUN";
  /** Task 60 (wait-f16): on a RUN map, the AIs are still choosing what to look into (no path is named yet). */
  pending?: boolean;
  /** Task 60 (wait-d1): "+ N more to explore", the menu paths the person left out; absent without branches. */
  more?: readonly V4MoreItem[];
  /** Task 60: "Also raised, not looked into", the points the gap round found that no path took (AI text). */
  alsoRaised?: readonly string[];
  /** Task 60: the main answer's trust word, worked out from its paths' words; null on a RUN map (the main answer comes last). */
  mainTrust?: TrustWord | null;
  /** Task 60 (wait-f16): the box "Let the AIs carry on to the report without asking me" was ticked. */
  carryOnToReport?: boolean;
  /** On the owner's map of a public debate: the page's newest report is older than a change the page shows. */
  publicReportOlder?: true;
  /** What would change the answer now, as the read gives it (`open_now`); absent when the read says nothing beyond the first answer. */
  openNow?: OpenNow;
  /**
   * On a person's own map: what each dig of a card under the main question gave back (lib/v4/digResult.ts V4CardResult), each named by its
   * dig when the read names it. Absent: no such dig gave back a result.
   */
  cardResults?: readonly V4CardResult[];
  /**
   * Only AIs from one company took part (the run read's or the public read's `one_company`): no word on this map is "Sure" or "Sure, for
   * the case named" (lib/v4/trust.ts oneCompanyMap), and its lines that would say a second AI may still check it say it plainly. Absent:
   * several companies, as on every other debate.
   */
  oneCompany?: true;
  /**
   * The main answer as it stands was written and checked by the AIs of one company (the newest main-answer version's `one_company`, on a
   * debate of several companies a one-company dig rewrote): its word is never "Sure" nor "Sure, for the case named" and it carries the
   * one-company note (lib/v4/trust.ts answerOneCompanyMap). Only the answer: the paths and points keep their own words. Absent otherwise.
   */
  answerOneCompany?: true;
  /**
   * No AI could check the main answer as it stands (its end game's `unchecked`): it has no word of how sure it is and no sentence on it, and
   * the page says that no AI could check it (lib/v4/trust.ts answerUncheckedMap, which sets `answerOneCompany` too: whatever that withholds
   * from the answer is withheld here, and its note, which says the answer was checked, is not drawn). Absent otherwise.
   */
  answerUnchecked?: true;
}>;

/** Row D / sieve 2026-10-26: the reading level is chosen once; ids follow the D1 prototype's three choices. */
export const READING_LEVELS = ["plain", "background", "expert"] as const;
export type ReadingLevel = (typeof READING_LEVELS)[number];

/** Row D decision 5: a Quick/Thorough switch on every dig, quick by default. */
export const DIG_MODES = ["quick", "thorough"] as const;
export type DigMode = (typeof DIG_MODES)[number];

/**
 * V4 initial: a dig is a follow-up debate started from an open question. Fix wave 1 (Decision A): nothing is stored in
 * the browser; links are kept in memory for this visit. N11 (2026-10-29): each new dig's link is recorded in the account
 * (lib/v4/accountMemory.ts); digs made before that are found again from the account's question list by text
 * (lib/v4/digIndex.ts).
 */
export type DigLink = Readonly<{
  parentRunId: string;
  childRunId: string;
  /** The open question ids it was started from (several when picked together in the tray). */
  openQuestionIds: readonly string[];
  /** The questions as shown when the dig started (AI text). */
  questions: readonly string[];
  /** null: unknown (a dig found again from the account's question list by text; a recorded dig knows it). */
  mode: DigMode | null;
  /** ISO time; null when unknown (a dig found again from the account's question list by text; a recorded dig knows it). */
  startedAt: string | null;
  /**
   * dig-f20: who wrote the first thing the dig looked into, when the page knows it (a dig started in this visit): "AI" for
   * an AI suggestion as written, an open question or a whole path; "PERSON" for the person's own view or their edit of a
   * suggestion. Absent: unknown (the dig's own answer tells once it is done).
   */
  firstBy?: "AI" | "PERSON";
  /**
   * EU AI Act Art. 50(2), dig-f20 per item: who wrote each of `questions`, in its order, when the page knows it (a dig started
   * in this visit; lib/v4/mapLooks.ts questionsByOf). Absent: unknown (digQuestionIsAi then asks the dig's own answer).
   */
  questionsBy?: readonly ("AI" | "PERSON")[];
}>;

/**
 * Decision 29: one clarifying question the person answered, as the AI (or, when no AI read the question, the page's generic purpose question)
 * asked it. `other`: the person pressed "Other", so `answer` is what they typed, blank until they do.
 * Intent first (plan 2026-12-21, Task 4): on an answer to the outcome question ("What should the answer give you?") that asks for a
 * thing, `result: true` and, for an offered answer, `brief`, the outcome question's brief for it (a typed "Other…" answer's brief is
 * its own words, read when it is sent). Absent on every other answer.
 */
export type V4GoalAnswer = Readonly<{ question: string; answer: string; other: boolean; result?: true; brief?: string }>;

/** D2 "How we read your question": the optional parts a person may set. Every part is optional and starts unset. */
export type V4Goal = Readonly<{
  /** The clarifying questions answered, in the order they are shown. */
  answers: readonly V4GoalAnswer[];
  /** What matters most when the answers pull apart, in the person's words. */
  matters: string;
  // V4 start step, Task 67 (decision 2): no own angles here. A person's own angle is a path added at the choosing step,
  // never a sentence added to the question; an old debate's stored angles still read (PurposeLines keeps `angles`).
}>;

export const EMPTY_GOAL: V4Goal = Object.freeze({ answers: Object.freeze([]), matters: "" });

/**
 * V4 start step, Task 68 (read-d2, read-d3, choose-d2): what Start hands to the ask. `questionLine` is the question box's
 * line (the line read at Next, with the answer sentences and the person's typing); `startCheck` is the check of Next as it
 * was given (`{ref}`, or `{ref, original_question_line}` after an accepted rewrite); `startPaths` the chosen paths;
 * `carryOnToReport` the ticked carry-on box. Each is absent when the page has none: no member, today's ask. `ownWords`:
 * everything the person wrote into the paths (titles and questions of their own paths, own texts), which the page's
 * crisis check reads before anything is sent; it never goes on the wire as such.
 */
export type V4StartHandOver = Readonly<{
  questionLine: string;
  startCheck?: StartCheck;
  startPaths?: StartPaths;
  carryOnToReport?: true;
  ownWords: readonly string[];
  /**
   * V4 start step, Task 76f (saved-questions spec §3.7): the question the account keeps for this step 2, which the server
   * removes once it accepts the debate. Absent: none kept.
   */
  savedQuestionId?: string;
  /** A dig started from its brief: the brief's own lines as the server signed them (the ask's `dig_brief_ref`). Absent: none. */
  digBriefRef?: string;
  /** A dig of the person's own debate once it is public: it reads a refusal named text by text, as a public page's dig does. */
  digOnPublic?: true;
  /** Which question or dig box the calls before this Start were made for (lib/v4/beforeStartId.ts). Absent: none is said. */
  beforeStartId?: string;
  /**
   * The reading step ran for this question, whichever button sends it and whether or not a check or a list came of it: its calls were
   * counted, so what the page says of this ask never says that nothing was used from the quota. For the page only, never on the wire.
   */
  readingRan?: true;
  /**
   * An AI was asked for something of this dig before it was sent (its brief, or one question for picks put together), and that was counted:
   * the same for a dig. For the page only, never on the wire.
   */
  countedBefore?: true;
}>;

/**
 * What the page saw earlier, per item id: the item's word (a trust word, a fate or a dig state). In memory for this visit;
 * N7: the account keeps the last one per debate (lib/v4/accountMemory.ts), never the browser.
 */
export type SeenSnapshot = Readonly<{ at: string; items: Readonly<Record<string, string>> }>;

/** D4: what changed while the person was on the page (fix wave 1: "while you were here", in memory only). */
export type V4Change = Readonly<{
  id: string;
  kind: "ADDED" | "CHANGED";
  /** The word it had before (CHANGED only). */
  before: string | null;
  now: string;
}>;

/** A dig as the map shows it: the link, plus what its follow-up debate has become. */
export const DIG_STATES = ["WAITING", "RUNNING", "DONE", "FAILED"] as const;
export type DigState = (typeof DIG_STATES)[number];
export type DigView = Readonly<{
  link: DigLink;
  state: DigState;
  /** DONE: the follow-up's story headline (AI text), when its story is ready. */
  headline: string | null;
  /** DONE: the follow-up's trust counts. */
  counts: TrustCounts | null;
  /** DONE: how many of its points carry the grey `mark`. Absent when none does. */
  sameCompanyAgreed?: number;
  /**
   * W4-6: a dig of the new model (its answer says what it dug) rewrites the path it came from instead of writing a
   * story: its rewrite (null: it rewrites no path, a dig of an open question under the main question). Absent: a dig from
   * before R22, read by its story headline as before.
   */
  rewrite?: PathRewrite | null;
  /** W4-6: DONE, a new-model dig: its own points, each with its trust word and sources ("See the dig's points and sources"). */
  points?: readonly V4Point[];
  /** WAITING: it waits for its AIs, and why. Absent: it waits for something else. */
  waitsForAis?: WaitsForAis;
  /** W4-6 (the money rule): the dig's own run is paused at the month wall until this time (ISO); absent when it is not. */
  pausedUntil?: string;
  /**
   * Owner review 3 Nov (wait-f2, public-f16): paused at the month wall, and the server says it may continue now (its
   * `month_pause.can_continue`). Absent when the dig is not paused.
   */
  canContinue?: boolean;
  /**
   * Owner review 3 Nov (wait-f18): FAILED, the reason its own run stored (a code: the page shows only the plain sentence
   * chosen from it, lib/v3/runFailure.ts). Absent when it was not read (a dig whose run is gone, a dig read before this).
   */
  terminalReason?: string | null;
  /**
   * Owner review 3 Nov (dig-f12): FAILED, the question its own run was asked with (the site's text for the AIs, never shown),
   * so a dig rebuilt from its link is tried again only when it would ask exactly the same. Absent when it was not read.
   */
  questionLine?: string;
  /**
   * Owner review 3 Nov (wait-f18): FAILED, and the server confirmed that nothing was taken from the person's quota for it
   * (lib/v4/failedRun.ts). Absent: the server did not say, so the page says nothing about the quota.
   */
  quotaUntouched?: true;
  /** FAILED, and the server said that some of the person's quota was used for it. Absent: it did not say so. */
  quotaSomeUsed?: true;
  /**
   * V4 start step, Task 57i (the owner's answer of 7 Nov afternoon, "Continue the same dig"): FAILED, and its own run read says
   * Continue would continue it where it stopped (the contract's `continuable`), so "Try this dig again" continues this dig. Absent:
   * the server did not say so; the press digs afresh, as before.
   */
  continuable?: true;
  /**
   * V4 start step, Task 57m (owner 8 Nov: "We should stop after 2 continues that fail"): FAILED, and its own run read says it keeps failing
   * (the contract's `keeps_failing`: two continues of it failed again), so its panel offers nothing more, only its line and the report.
   */
  keepsFailing?: true;
  /** Migration 0257: with `keepsFailing`, or while it waits for AIs, its person ticked "Email me when it has finished" and the email waits (the contract's `finished_mail`). */
  finishedMail?: true;
  /**
   * Migration 0261: FAILED, and the team ended it (or it ended by itself; the contract's `ended`): it can never go on, so its panel says so
   * and offers nothing more but the report.
   */
  ended?: true;
  /**
   * map-f29 / dig-f20: DONE, a new-model dig: what it looked into, as its own answer names it (`Answer.dig.picks`: each
   * pick's words and who wrote them). Absent: not read yet, or a dig from before R22.
   */
  picks?: readonly Readonly<{ text: string; by: "AI_SUGGESTION" | "PERSON_EDITED" | "PERSON_OWN_VIEW" }>[];
  /**
   * Only AIs from one company wrote this dig (its own run read's `one_company`, whatever the debate above it is): what its points came to
   * is never said as sure (lib/v4/trust.ts), and its parts say the one-company lines. Absent: several companies, or not read.
   */
  oneCompany?: true;
}>;

/**
 * What the panel shows: the question itself, one path, one open question, one dig or (Task 60) "+ N more to explore"; on a public page's
 * map also one path a dig found under a path (`sub:<id>`, lib/v4/publicMap.ts PublicSub).
 */
export type V4Selection = "root" | `path:${string}` | `open:${string}` | `dig:${string}` | "more" | `sub:${string}`;

/**
 * W3-4: one thing a dig is made of, chosen on the map: an open question, one of a path's dig suggestions (its text as the
 * person left it: as written, or edited), or the person's own view at a path. `group` is the path it belongs to (null:
 * the main question itself); owner Q-D1, a dig combines picks of one group only (lib/v4/suggestions.ts). V4 start step,
 * Task 60: a "+ N more to explore" item of a path debate (MORE), under the main question.
 */
export type V4DigPick =
  | Readonly<{ kind: "OPEN"; key: string; group: string | null; question: V4OpenQuestion }>
  | Readonly<{ kind: "SUGGESTION"; key: string; group: string; suggestion: DigSuggestion; text: string }>
  | Readonly<{ kind: "OWN_VIEW"; key: string; group: string; text: string }>
  | Readonly<{ kind: "MORE"; key: string; group: null; more: V4MoreItem }>;

/** W3-4: what the person has chosen to dig so far: picks of one group, in the order they were chosen. */
export type V4DigDraft = Readonly<{ group: string | null; picks: readonly V4DigPick[] }>;

/** What a dig button digs into: one path, one or more open questions (the tray), or the person's picks (W3-4). */
export type DigTarget =
  | Readonly<{ kind: "path"; path: V4Path }>
  | Readonly<{ kind: "open"; questions: readonly V4OpenQuestion[] }>
  /** `path`: the path the picks belong to (null: the main question), whose line the dig's question names first. */
  // `ofPoint`: made by a point's own button with angles ticked for it: the first pick is the point the dig hangs under, never a path.
  | Readonly<{ kind: "picks"; path: V4Path | null; picks: readonly V4DigPick[]; ofPoint?: true }>;

/**
 * The dig brief as the person started it: the question the dig will try to settle (the brief's, edited or not, or the point's own
 * words when no brief could be made) and the person's answers to the brief's questions. The dig's question is this question, with
 * no fixed wording around it (lib/v4/askText.ts digQuestion).
 */
export type DigBriefChoice = Readonly<{ question: string; answers: readonly PurposeAnswer[];
  /** The brief's note for the AIs who argue the dig (what is already found, the candidates, what counts as settled); absent: none. */
  note?: string;
  /** What of it the person wrote themselves (an edited question, an answer typed under "Other…"): read for crisis words at the press. */
  ownWords: readonly string[];
  /** Of an edited question, the part they typed, where the rest is the brief's or the point's words. */
  ownQuestion?: string;
  /**
   * How wide, one path for each candidate: the brief's candidates as the server signed them, sent as the dig's paths (DIG_PICKS, each
   * the AI's suggestion). Absent: one path, the candidates argued against each other (the brief's note names them).
   */
  paths?: StartPaths;
  /** The brief's own lines as the server signed them (sent as the ask's `dig_brief_ref`); absent where it signed none. */
  wordsRef?: string;
  /** An AI wrote the brief, so its call was counted before the dig was sent; absent: no brief could be made. */
  made?: true }>;

/**
 * A dig waiting out its Undo window. Nothing is sent before `sendsAt`. V4 start step, Task 79 (dig-f35):
 * `paths`, a path debate's dig of picks as the person shaped them (DIG_PICKS); absent, today's dig (one path per pick there).
 * `brief`: the dig was started from its brief; absent, its question is written from the point as before.
 */
export type PendingDig = Readonly<{ target: DigTarget; mode: DigMode; sendsAt: number; paths?: StartPaths; brief?: DigBriefChoice;
  /** A failed dig asked again word for word: its own question line, sent as it is. */
  questionLine?: string;
  /** The share its button said, where the page's own figures are not this dig's (a failed dig tried again as deep as it was); null, not known. */
  sharePercent?: number | null;
  /** The box "Keep this dig private" ticked on the author's map of their public debate: the dig goes on their private copy. */
  keepPrivate?: true;
  /** The page said that this dig stays private (it holds a private dig of the author's public debate): the server never starts it publicly. */
  staysPrivate?: true;
  /** The dig the server held because only one company's AIs can be reached, which the person chose to start anyway: sent again as it was. */
  oneCompany?: OneCompanyAsk;
  /** With `oneCompany`: the person chose to wait for the other companies' AIs instead. */
  waitForOthers?: true }>;
