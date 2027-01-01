import { z } from "zod";
import {
  DIG_RESULT_LIMITS, DigStillOpenSchema, END_GAME_LIMITS, EndGameSchema, endGamePlainTexts, oneLineText, wholeText, type EndGameLineState,
  type MakerLineage
} from "@debateai/contract";
import { TypedDomainError, processTalkIssues, replyProseFieldsAt } from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, buildFramedPrompt, buildFramedRepairPrompt, decodeModelJson, decodedRepairsOf, parsedWithRepairs, rememberingAcceptedReply,
  contentRepairsOf, refusalIssuesOfRefusal, schemaFailureLocator, ProviderContentUnacceptedError, type ContentClassification, type FramedMaterialField, type FramedPrompt,
  type ModelReplyFacts, type PromptContract, type PromptPacket, type ProviderCallRequest, type RejectedProviderContent, type SentPacketCount
} from "@debateai/providers";
import { ANSWER_BACKUP_POLICY } from "@debateai/register";
import {
  checkerOnRecordOf, correctedByWhoeverCan, otherWritersOf, pickBackupStoryteller, runWithBackupWriters, storyBackupCheckerOf, storyCheckerBackupSignalOf,
  type RevisionStandIns, type StoryBackupCandidate, type StoryCheckerBackups, type StoryFirstWrite
} from "./backup.js";
import { marksIn, withoutEndMarks } from "./end-game-prompts.js";
import {
  REF_WORD, findingForPerson, holdsText, isShownMark, shownToAi, tidyAttack, tidyCheck, tidyWriter, type ReplyRepairs, type ShownToAi, type Tidied
} from "./end-game-reply.js";
import { refusalPayerOf } from "./end-game-payer.js";
import { REPORT_REPLY_ISSUES, type OverallAnswerCall } from "./investigation-report.js";
import { storyFailureCause, storyFailureCode, type StoryCallRecord, type StoryLoopOutcome, type StoryLoopVerdict } from "./loop.js";
import type { StoryRoleMaker } from "./writer.js";

/** An attacker's call on the end game: its prefix, read wherever a call is classified (an answer call, the answer checker's step). */
export const END_GAME_ATTACK_PREFIX = "ENDGAME:ATTACK:";

/**
 * Attacker `n` (1 to 3, its seat) at its `turn` (0 the first asking, 1 and on a later one): ENDGAME:ATTACK:<n + 3 × turn>, so no two
 * askings of any seat share a key, whichever copy of the run asks.
 */
export function endGameAttackKey(n: number, turn: number): string {
  if ((n !== 1 && n !== 2 && n !== 3) || !Number.isSafeInteger(turn) || turn < 0) {
    throw new TypedDomainError("END_GAME_ATTACK_CALL_SITE_INVALID", "An attack's call is of attacker 1 to 3, at a whole turn from 0");
  }
  return `${END_GAME_ATTACK_PREFIX}${String(n + 3 * turn)}`;
}

/**
 * THE END GAME AS ITS WRITER GIVES IT (design 2026-12-22, part 6): the reply's fields, read and not yet checked by code. `rests_on` names
 * refs of the material (notebook entries, paths, points, pages); `entries` says of every notebook entry whether the answer used it or why it
 * was set aside; `checking_changed` is the repair's sentence, null on a first writing. What is stored and shown is the contract's `EndGame`.
 */
export type EndGameDraft = Readonly<{
  title: string;
  parts: readonly {
    heading: string | null;
    lines: readonly { text: string; state: EndGameLineState; other: string | null; why: string | null; rests_on: readonly string[] }[];
  }[];
  choices: readonly { choice: string; why: string; rests_on: readonly string[] }[];
  entries: readonly { entry: string; used: boolean; why: string | null }[];
  why_this_version: string;
  stands_against: string;
  what_next: string;
  checking_changed: string | null;
}>;

/** What code can find wrong with a draft against the notebook (apps/runner/src/end-game-checks.ts). The one list of these kinds. */
export type EndGameGapKind =
  | "SETTLED_MISSING"
  | "SETTLED_AMOUNT_DIFFERS"
  | "OPEN_NOT_SHOWN"
  | "EXAMPLE_NOT_PLACED"
  | "ENTRY_NOT_ACCOUNTED"
  | "AMOUNT_NOT_FOUND";

/* ----------------------------------------------------------------- the replies */

const L = END_GAME_LIMITS;
/** The rule every shape below breaks under: the follow-up then says the form was not kept (packages/providers content-follow-up.ts). */
const FORM_BROKEN = "SCHEMA_FAILED" as const;
const words = (max: number) => wholeText.max(max);
/** A text or null; a blank text says nothing, so it reads as null. */
const orNull = <T extends z.ZodType<string>>(text: T) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), text.nullable());
const ref = z.string().trim().min(1).max(32);
const refOrNull = orNull(ref);

/** A line's state as the form names it, and as the contract does. */
const LINE_STATES = Object.freeze({ settled: "SETTLED", still_open: "STILL_OPEN", not_argued: "NOT_ARGUED" } as const satisfies Record<string, EndGameLineState>);

const LineReplySchema = z.object({
  // A mark copied from the answer the writer was shown goes first, so every limit reads the text a person will.
  text: z.preprocess((text) => (typeof text === "string" ? withoutEndMarks(text).text : text), oneLineText(L.lineMaxChars)),
  state: z.enum(["settled", "still_open", "not_argued"]).transform((state): EndGameLineState => LINE_STATES[state]),
  other: orNull(oneLineText(L.noteMaxChars)),
  why: orNull(words(L.noteMaxChars)),
  rests_on: z.array(ref)
}).strict().superRefine((line, context) => {
  const broken = (path: string) => { context.addIssue({ code: "custom", path: [path], message: FORM_BROKEN }); };
  if (line.state === "STILL_OPEN") {
    if (line.why === null) broken("why");
  } else {
    if (line.other !== null) broken("other");
    if (line.why !== null) broken("why");
  }
  if (line.state === "NOT_ARGUED" && line.rests_on.length > 0) broken("rests_on");
});

const EntryReplySchema = z.object({ entry: ref, used: z.boolean(), why: orNull(words(L.entryTextMaxChars)) }).strict()
  .superRefine((entry, context) => {
    if (!entry.used && entry.why === null) context.addIssue({ code: "custom", path: ["why"], message: FORM_BROKEN });
  });

const reasons = EndGameSchema.shape.reasons.shape;
const writeShape = {
  title: EndGameSchema.shape.title,
  parts: z.array(z.object({ heading: orNull(oneLineText(L.headingMaxChars)), lines: z.array(LineReplySchema).min(1).max(L.linesPerPartMax) }).strict())
    .min(1).max(L.partsMax),
  choices: z.array(z.object({ choice: words(L.noteMaxChars), why: words(L.noteMaxChars), rests_on: z.array(ref) }).strict()).max(L.choicesMax),
  entries: z.array(EntryReplySchema),
  why_this_version: reasons.why_this_version, stands_against: reasons.stands_against, what_next: reasons.what_next
};
const repairShape = { ...writeShape, checking_changed: words(L.checkingChangedMaxChars) };
/** After a dig: what moved and what the dig settled and left open. Their sizes and texts never refuse the reply (`updateOf`). */
const updateShape = { moved: z.string(), settled: z.string(), still_open: z.object({ text: z.string(), would_settle: z.string() }).strict().nullable() };

export const EndGameWriteReplySchema = z.object(writeShape).strict();
export const EndGameRepairReplySchema = z.object(repairShape).strict();
export const EndGameWriteAfterDigReplySchema = z.object({ ...writeShape, ...updateShape }).strict();
export const EndGameRepairAfterDigReplySchema = z.object({ ...repairShape, ...updateShape }).strict();

const findingText = words(L.reasonMaxChars);
/** At most as many gaps as an answer may have lines: a guard against a runaway, never a number a real check comes near. */
const GAPS_MAX = L.partsMax * L.linesPerPartMax;
export const EndGameCheckReplySchema = z.object({
  gaps: z.array(z.object({ gap: findingText, entry: refOrNull, line: refOrNull, change: findingText }).strict()).max(GAPS_MAX)
}).strict();
/** An attacker found something, and then says why and gives the fix, or it found nothing and all four are null. */
export const EndGameAttackReplySchema = z.object({ found: orNull(findingText), why: orNull(findingText), fix: orNull(findingText), line: refOrNull }).strict()
  .superRefine((reply, context) => {
    const nothing = reply.found === null;
    for (const member of ["why", "fix"] as const) {
      if ((reply[member] === null) !== nothing) context.addIssue({ code: "custom", path: [member], message: FORM_BROKEN });
    }
    if (nothing && reply.line !== null) context.addIssue({ code: "custom", path: ["line"], message: FORM_BROKEN });
  });

type WriterReply = z.infer<typeof EndGameWriteReplySchema> & Readonly<{ checking_changed?: string }> & Partial<AnswerUpdateFields>;
type CheckReply = z.infer<typeof EndGameCheckReplySchema>;
type AttackReply = z.infer<typeof EndGameAttackReplySchema>;

/**
 * Every text of the replies above that a person may read, for the language check the caller builds (`EndGameCall.languageCheck`) and the
 * process-talk and ref checks: the writer's, the checker's gap, an attacker's finding and its reason, and what a dig changed. The exact
 * change a checker or an attacker asks for (`change`, `fix`) is for the writer alone, so it is not one.
 */
export const END_GAME_PROSE = Object.freeze(["title", "parts.*.heading", "parts.*.lines.*.text", "parts.*.lines.*.other", "parts.*.lines.*.why",
  "choices.*.choice", "choices.*.why", "entries.*.why", "why_this_version", "stands_against", "what_next", "checking_changed", "gaps.*.gap", "found", "why",
  "moved", "settled", "still_open.text", "still_open.would_settle"] as const);

/**
 * The words shaped like a ref that the material's own texts use (`EndGameMaterial.ordinaryRefWords`), as `reportOrdinaryRefWordsOf` reads
 * them, a notebook entry's and a line's shape included. For JSON fields, where a ref handed out is always a whole string.
 */
export function endGameOrdinaryRefWordsOf(contents: readonly string[]): ReadonlySet<string> {
  const own = /"[APGWNL]\d+(?:\.D\d+)?"/gu;
  return new Set(contents.flatMap((content) => content.replace(own, "").match(REF_WORD) ?? []));
}

/** Those of them the answer itself is made of; what a dig changed has its own rules (`updateOf`). */
const WRITER_PROSE = Object.freeze(END_GAME_PROSE.filter((name) => !["gaps.*.gap", "found", "why", "moved", "settled", "still_open.text",
  "still_open.would_settle"].includes(name)));

/* ----------------------------------------------------------------- the call */

/** The four instructions, handed in: this file asks whatever it is given. */
export type EndGameContracts = Readonly<{ write: PromptContract; check: PromptContract; attack: PromptContract; repair: PromptContract }>;
export type EndGameStep = "WRITE" | "REPAIR" | "CHECK" | "CHECK_AGAIN";
/** One thing found wrong with the answer: by code, by the checker, or by an attacker (whose fix is its `change`). */
export type EndGameFinding = Readonly<{ by: "CODE" | "CHECK" | "ATTACK"; line: string | null; entry: string | null; found: string;
  why: string | null; change: string | null;
  /** The two texts as a person may read them, where the AI's own hold its marks (L3, N4) or were cut: the writer reads the AI's own. */
  shown?: Readonly<{ found: string; why: string | null }>;
  /** The line it was on in the answer before its repair, when that line is not found in the repaired one (`line` is then null). */
  wasLine?: string }>;
/** `shared`: the dossier, wanted, the notebook and the pages, the same bytes on every call; `closing`: the reader and the language, last. */
export type EndGameMaterial = Readonly<{ shared: readonly FramedMaterialField[]; closing: readonly FramedMaterialField[]; refs: ReadonlySet<string>;
  questionLine: string; ordinaryRefWords?: ReadonlySet<string>;
  /** What a ref stands for, in words: a notebook entry's text, a path's title. Null when nothing tells. */
  wordsOfRef?: (ref: string) => string | null }>;
/** What a dig changed: "" and null for a part that says nothing, or that broke a rule and was left out. */
export type AnswerUpdateFields = Readonly<{ moved: string; settled: string; still_open: { text: string; would_settle: string } | null }>;

/** One attacker: its seat's number, which gives its call's key, and the AI that sits in it. */
export type EndGameAttacker = Readonly<{ n: number; seat: StoryRoleMaker }>;
/** An attack that was asked for and gave no answer: its seat, its AI, and what ended it. */
export type EndGameLostAttack = Readonly<{ n: number; providerRef: string; error: unknown }>;

/**
 * What the caller hands in. `codeGaps`, `fits`, `textOf`, `attackersFor` and `updateFields` are pure and expected not to throw. If one does:
 * `fits` and `textOf` fail the call they are read for, as if its AI had failed, and so does `updateFields`; `codeGaps` on the repaired answer
 * leaves the first one, as a failed repair does; `attackersFor` and `lastAttacker` leave the answer without their attackers. Only `codeGaps` on the first answer is not
 * caught, and its error leaves as it came: the caller finishes the answer with the same code, which would fail there the same way.
 */
export type EndGameCall = Readonly<{
  runId: string; subjectItemId: string; contractHash: string; lane: "served" | "story"; contracts: EndGameContracts;
  /** `backup`: a writing step by a backup writer (its repair too), a checking step by a backup checker. */
  keyOf: (step: EndGameStep, backup: boolean) => string;
  attackKeyOf: (n: number) => string;
  writer: StoryRoleMaker; checker: StoryRoleMaker; writerBackups: StoryCheckerBackups; checkerBackups: StoryCheckerBackups;
  /** Who repairs an answer whose writer cannot be asked (`correctedByWhoeverCan`). Absent: nobody, and the answer is kept as it is. */
  revisionStandIns?: RevisionStandIns;
  /**
   * Who attacks the answer: asked once, when it is written and first checked, with the AI that really wrote it and every AI that failed until
   * then (writers and checkers), so no AI attacks its own answer. The caller knows the plan's number and the rule on companies; none on Free
   * and after a dig.
   */
  attackersFor: (writerRef: string, failedRefs: readonly string[]) => readonly EndGameAttacker[];
  /**
   * Who attacks when not one of those attacks came back (`lost`; empty when nobody was named): one more attack, so that the answer was read
   * once more before it is shown. The caller sees to the price: its key is a free seat's, or one whose own call cost nothing. Absent or null: nobody.
   */
  lastAttacker?: (writerRef: string, lost: readonly EndGameLostAttack[]) => EndGameAttacker | null;
  /**
   * Present once the repair of this answer is on record: a new first check could only change what the repair is asked and buy it a second
   * time, so nobody is asked for one. `checkerRef`: the checker whose first reading is on record, which is read back; null: nobody's is.
   */
  checkOnRecord?: Readonly<{ checkerRef: string | null }>;
  /**
   * After a dig: whether an earlier copy got exactly this reading answered. The checker it is on record with then reads it back, the planned one
   * or a backup; a reading of other material is on record with nobody, so it is asked as if nothing were. Absent: nothing is looked up.
   */
  checkHeld?: (request: ProviderCallRequest) => boolean;
  /** Whether the checker reads a repaired answer once more (paid plans). */
  secondReading: boolean;
  afterDig: boolean;
  material: EndGameMaterial;
  codeGaps: (draft: EndGameDraft) => readonly EndGameFinding[];
  /** Whether the draft's plain texts stay within what the previous release reads. */
  fits: (draft: EndGameDraft) => boolean;
  /** The draft as other AIs read it, its lines numbered L1, L2, … over all parts. */
  textOf: (draft: EndGameDraft) => string;
  /** After a dig: what the reply says the dig changed, as the checker reads it beside the answer. Absent: the checker reads the answer alone. */
  updateFields?: (update: AnswerUpdateFields) => readonly FramedMaterialField[];
  send: OverallAnswerCall["send"]; guard: OverallAnswerCall["guard"];
  /** Built over `END_GAME_PROSE`: one check for every reply. */
  languageCheck: OverallAnswerCall["answerLanguageCheck"];
  randomBytes: (size: number) => Buffer;
  writerBound: ProviderCallRequest["bound"]; checkerBound: ProviderCallRequest["bound"];
  /** A stop that ends this copy of the run: it leaves as it came, whichever call met it. */
  endsCopy: (error: unknown) => boolean;
  log: (event: string, detail: Record<string, unknown>) => void;
}>;

export type EndGameWritten =
  | Readonly<{ outcome: "WRITTEN"; draft: EndGameDraft;
    /** Only after a dig. */
    update: AnswerUpdateFields | null;
    /** What is still objected to on `draft`; a finding's `line` is a line of `draft`. */
    standing: readonly EndGameFinding[];
    /** Whether a checker read the answer, before or after its repair. */
    checked: boolean;
    /** How many attackers answered, "found nothing" included; one that failed or was refused did not. */
    attacked: number;
    repaired: boolean;
    /** The checker's reading of the repaired answer. NOT_DUE: the plan has none, or nothing was repaired. UNAVAILABLE: due, and nobody could. */
    secondReading: "RAN" | "NOT_DUE" | "UNAVAILABLE";
    /** The reply `draft` is, and the checker's replies (never an attacker's). */
    writerArtifactRef: string; checkerArtifactRefs: readonly string[]; writerLineage: MakerLineage; checkerLineage: MakerLineage | null;
    /** The served reply's round, as the main answer counts them: 1 the first writing, 2 its repair, 3 a backup writer's, 4 its repair. */
    attempt: number }>
  | Readonly<{ outcome: "FAILED"; failureCode: string; cause: string }>;

/** The names of a finding's members where the writer reads them (`findings`), and the material's names for the answer itself. */
export const END_GAME_FINDING_FIELDS = Object.freeze(["line", "entry", "found", "why", "change"] as const);
const field = (name: "candidate_answer" | "your_answer" | "findings", content: string): FramedMaterialField => Object.freeze({ name, content });

/* ----------------------------------------------------------------- reading a reply */

type Issue = Readonly<{ code: "custom"; path: readonly (string | number)[]; message: string }>
  /** A size limit as the schema library says it, so the follow-up states it (packages/providers `issueSizeLimit`): `origin` gives the unit. */
  | Readonly<{ code: "too_big"; origin: "string"; maximum: number; inclusive: true; path: readonly string[]; message: string }>;
const issueAt = (message: string, path: readonly (string | number)[]): Issue => Object.freeze({ code: "custom", path, message });
/**
 * How one kind of reply is read: `tidy` mends its form in code (./end-game-reply.ts), then the schema reads it, then code's checks
 * (`issuesOf`), then the question's language (over `spoken`, the texts it is checked on).
 */
type ReplyForm<T, M extends Tidied> = Readonly<{ schema: z.ZodType<T>; tidy: (said: unknown, repairs: ReplyRepairs) => M;
  issuesOf: (value: T, mended: M) => readonly Issue[]; spoken: (value: T) => unknown }>;
/** `said`: the reply as decoded, before anything was mended; `mended`: what `tidy` made of it. */
type ReadReply<T, M> = Readonly<{ value: T; said: unknown; mended: M }>;
type Read<T, M> = Readonly<{ classification: ContentClassification; reply: ReadReply<T, M> | null }>;

/** As many mends as a stored reply may name: with one more, the reply itself could not be stored. */
const STORED_REPAIRS_MAX = 16;

/** A refusal's places as the reply itself has them, where items of a list were left out: the follow-up names and patches those. */
const inReplyOrder = (issues: readonly unknown[], kept: Tidied["kept"]): readonly unknown[] =>
  (kept === undefined ? issues : (issues as readonly Readonly<{ path?: readonly PropertyKey[] }>[]).map((issue) => {
    const at = issue.path?.[0] === kept.member && typeof issue.path[1] === "number" ? kept.at[issue.path[1]] : undefined;
    return at === undefined ? issue : { ...issue, path: [kept.member, at, ...issue.path!.slice(2)] };
  }));

/** The rules a refusal names, each once. */
const codesOf = (refusal: Readonly<{ parseStatus: string; parseError: string }>): readonly string[] =>
  [...new Set((refusalIssuesOfRefusal({ ...refusal, names: new Set() }) ?? []).map((issue) => issue.code))];

function readReply<T, M extends Tidied>(content: string, reply: ModelReplyFacts | undefined, form: ReplyForm<T, M>,
  language: EndGameCall["languageCheck"]): Read<T, M> {
  const read = (said: unknown) => {
    const repairs: ReplyRepairs = new Set();
    const mended = form.tidy(said, repairs);
    return { repairs, mended, parsed: form.schema.safeParse(mended.value) };
  };
  const decoded = decodeModelJson(content, reply, { trailingObjectAccepted: (value) => {
    const { mended, parsed } = read(value);
    return parsed.success && form.issuesOf(parsed.data, mended).length === 0;
  } });
  if (!decoded.ok) return { classification: { parseStatus: "PARSE_FAILED", parseError: decoded.error }, reply: null };
  const { repairs, mended, parsed } = read(decoded.value);
  const refused = (issues: readonly unknown[]): Read<T, M> => {
    const refusal = { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(inReplyOrder(issues, mended.kept)) } as const;
    const payer = refusalPayerOf({ codes: codesOf(refusal), holdsText: holdsText(decoded.value), isWhole: reply?.finishReason !== "length" });
    return { classification: { ...refusal, ...(payer === "SITE" ? { sitePays: true as const } : {}) }, reply: null };
  };
  if (!parsed.success) return refused(parsed.error.issues);
  const own = form.issuesOf(parsed.data, mended);
  const issues = own.length === 0 ? language?.(form.spoken(parsed.data)) ?? [] : own;
  if (issues.length > 0) return refused(issues);
  return { classification: parsedWithRepairs([...decodedRepairsOf(decoded), ...repairs].slice(0, STORED_REPAIRS_MAX)), reply: { value: parsed.data, said: decoded.value, mended } };
}

/** A text of the writer's that names a ref it was given, then one that tells how the answer was made. */
function proseIssues(value: unknown, material: EndGameMaterial, shown: ShownToAi): readonly Issue[] {
  const named = replyProseFieldsAt(value, END_GAME_PROSE).filter(({ text }) => (text.match(REF_WORD) ?? []).some((word) => isShownMark(word, shown)));
  return named.length > 0 ? named.map((prose) => issueAt(REPORT_REPLY_ISSUES.refInProse, prose.path)) : talkIssues(value, material);
}
const talkIssues = (value: unknown, material: EndGameMaterial): readonly Issue[] => processTalkIssues(value, END_GAME_PROSE, material.questionLine);
/** What an AI was shown: the material, and the answer with its numbered lines where it read one. */
const shownWith = ({ refs, ordinaryRefWords, wordsOfRef }: EndGameMaterial, draft: EndGameDraft | null): ShownToAi =>
  shownToAi({ draft, refs, ordinary: ordinaryRefWords, wordsOfRef });

/** The answer alone, without what a dig changed: only it can refuse a writer's reply. */
function answerOf({ moved: _moved, settled: _settled, still_open: _stillOpen, ...answer }: WriterReply): WriterReply {
  return answer;
}
const draftOf = (reply: WriterReply): EndGameDraft => Object.freeze({ ...answerOf(reply), checking_changed: reply.checking_changed ?? null }) as EndGameDraft;

/** The members of each of the two plain texts whose length the writer decides, and the draft without each. The title is short by its own limit. */
const PLAIN_TEXT_MEMBERS: readonly (readonly (readonly [name: string, without: Partial<EndGameDraft>])[])[] = Object.freeze([
  [["parts", { parts: [] }]],
  [["why_this_version", { why_this_version: "" }], ["stands_against", { stands_against: "" }], ["what_next", { what_next: "" }], ["choices", { choices: [] }],
    ["checking_changed", { checking_changed: null }]]
]);
/** How many characters of its own words a member has in its plain text. */
function ownCharsOf(draft: EndGameDraft, name: string): number {
  const texts = name === "parts" ? ["parts.*.heading", "parts.*.lines.*.text", "parts.*.lines.*.other"]
    : name === "choices" ? ["choices.*.choice", "choices.*.why"] : [name];
  return replyProseFieldsAt(draft, texts).reduce((sum, { text }) => sum + text.length, 0);
}

/**
 * An answer whose plain texts are too long, said where it is: of each text over the limit, the longest members, as few as can bring it down,
 * the longest first, an equal share of the room for each. The limit stated is in the member's own words: what code puts between them (a blank
 * line, a dash, brackets), which no AI knows of, is taken off for as many texts as the reply has. Kept by those named, with the others as they
 * are, it makes the text fit.
 */
function tooLongIssues(draft: EndGameDraft): readonly Issue[] {
  const lengthsOf = (one: EndGameDraft): readonly number[] => endGamePlainTexts({
    asked_for: "", title: one.title,
    parts: one.parts.map((part) => ({ heading: part.heading, lines: part.lines.map(({ rests_on: _refs, ...line }) => ({ ...line, unargued_amount: false })) })),
    choices: one.choices.map(({ choice, why }) => ({ choice, why })),
    reasons: { why_this_version: one.why_this_version, stands_against: one.stands_against, what_next: one.what_next },
    open: [], set_aside: [], checking_changed: one.checking_changed, builds_on: null, harm: false
  }).map((text) => text.length);
  const whole = lengthsOf(draft);
  const issues = PLAIN_TEXT_MEMBERS.flatMap((members, at): readonly Issue[] => {
    const total = whole[at]!;
    if (total <= L.plainTextMaxChars) return [];
    const sizes = members.map(([name, without]) => ({ name, size: total - lengthsOf({ ...draft, ...without })[at]! }))
      .sort((left, right) => right.size - left.size);
    let rest = total;
    for (const [index, { size }] of sizes.entries()) {
      rest -= size;
      const most = Math.floor((L.plainTextMaxChars - rest) / (index + 1));
      if (index + 1 < sizes.length && most < sizes[index + 1]!.size) continue;
      return sizes.slice(0, index + 1).map(({ name, size: own }): Issue => Object.freeze({
        code: "too_big", origin: "string", maximum: most - (own - ownCharsOf(draft, name)), inclusive: true, path: Object.freeze([name]),
        message: FORM_BROKEN
      }));
    }
    return [];
  });
  // The caller's own limit was stricter than the contract's: only it knows by what.
  return issues.length > 0 ? issues : [issueAt(FORM_BROKEN, ["parts"])];
}

/** The refs were read already (`tidyWriter`): one that is still unknown here is a reply that knows none. */
function writerIssues(reply: WriterReply, call: EndGameCall, shown: ShownToAi): readonly Issue[] {
  const { refs } = call.material;
  const unknown = (names: readonly string[]): boolean => names.some((name) => !refs.has(name));
  const wrongRefs = [
    ...reply.parts.flatMap((part, at) => part.lines.flatMap((line, on) =>
      (unknown(line.rests_on) ? [issueAt(REPORT_REPLY_ISSUES.unknownRef, ["parts", at, "lines", on, "rests_on"])] : []))),
    ...reply.choices.flatMap((choice, at) => (unknown(choice.rests_on) ? [issueAt(REPORT_REPLY_ISSUES.unknownRef, ["choices", at, "rests_on"])] : []))
  ];
  if (wrongRefs.length > 0) return wrongRefs;
  const prose = proseIssues(answerOf(reply), call.material, shown);
  if (prose.length > 0) return prose;
  const draft = draftOf(reply);
  return call.fits(draft) ? [] : tooLongIssues(draft);
}

/**
 * What a dig changed, each of the three on its own: one that is too long, names a ref, tells how the answer was made or is in another
 * language is left out ("" or null) and never sends the whole answer back, as in every main-answer update (`answerUpdateDraftOf`, whose
 * rules on sentences and on the dug point are the caller's, since this file does not know the dig).
 */
function updateOf(reply: WriterReply, call: EndGameCall, shown: ShownToAi): AnswerUpdateFields {
  const sound = (part: Readonly<Record<string, unknown>>): boolean =>
    proseIssues(part, call.material, shown).length === 0 && (call.languageCheck?.(part) ?? []).length === 0;
  const text = (name: "moved" | "settled", max: number): string => {
    const said = (reply[name] ?? "").trim();
    return said.length <= max && sound({ [name]: said }) ? said : "";
  };
  const open = DigStillOpenSchema.safeParse(reply.still_open);
  return Object.freeze({ moved: text("moved", DIG_RESULT_LIMITS.movedMaxChars), settled: text("settled", DIG_RESULT_LIMITS.settledMaxChars),
    still_open: open.success && sound({ still_open: open.data }) ? open.data : null });
}

/* ----------------------------------------------------------------- asking */

/** One fence for every call of one answer, so the shared fields are read from the cache; a material that holds it takes a fresh one. */
function framedWith(call: EndGameCall, contract: PromptContract, material: readonly FramedMaterialField[]): FramedPrompt {
  try {
    return buildFramedPrompt({ contract, material, randomBytes: call.randomBytes });
  } catch (error) {
    if (!(error instanceof TypedDomainError) || (error.code !== "PROMPT_FENCE_UNAVAILABLE" && error.code !== "PROMPT_CANARY_UNAVAILABLE")) throw error;
    return buildFramedPrompt({ contract, material });
  }
}

type Asked<T, M extends Tidied> = Readonly<{ maker: StoryRoleMaker; standsIn?: boolean; callSiteKey: string; role: "SYNTHESIZER" | "EVALUATOR";
  contract: PromptContract; own: readonly FramedMaterialField[]; bound: ProviderCallRequest["bound"];
  form: ReplyForm<T, M> }>;

/** One call's request, and what remembers the reply it accepted: `own` stands between the shared fields and the closing ones. */
function requestOf<T, M extends Tidied>(call: EndGameCall, input: Asked<T, M>) {
  const framed = framedWith(call, input.contract, [...call.material.shared, ...input.own, ...call.material.closing]);
  const reading = rememberingAcceptedReply((content, reply) => readReply(content, reply, input.form, call.languageCheck).classification);
  const request: ProviderCallRequest = Object.freeze({
    runId: call.runId, subjectItemId: call.subjectItemId, callSiteKey: input.callSiteKey, role: input.role, lane: call.lane,
    preferredResponseFormat: "json_object" as const, bound: input.bound, contractHash: call.contractHash, providerRef: input.maker.providerRef,
    packet: framed.packet, sharedFirstFieldCount: call.material.shared.length, sentInputTokensBelow: ANTHROPIC_TOKEN_COUNT.line,
    classifyContent: reading.classifyContent,
    buildRepairPacket: (rejected: RejectedProviderContent): PromptPacket => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)),
    vendorPacketOf: (recorded: PromptPacket, count?: SentPacketCount) => call.guard(recorded, count),
    // A stand-in's tries at the writer's call site are its own.
    ...(input.standsIn === true ? { attemptScope: "actor" as const } : {})
  });
  return { request, reading };
}

/** What the last reply of a refused call broke, in codes; none for any other failure. */
function refusedFor(error: unknown): Readonly<{ codes?: readonly string[] }> {
  if (!(error instanceof ProviderContentUnacceptedError)) return {};
  return { codes: codesOf({ parseStatus: error.lastParseStatus, parseError: error.lastParseError }) };
}

/** Throws what the call throws. */
async function ask<T, M extends Tidied>(call: EndGameCall, input: Asked<T, M>, log: EndGameCall["log"]): Promise<ReadReply<T, M> & Readonly<{ record: StoryCallRecord }>> {
  const { request, reading } = requestOf(call, input);
  const result = await call.send(input.maker, request);
  const { classification, reply } = readReply(result.content, reading.acceptedAs(result.content).reply, input.form, call.languageCheck);
  if (reply === null) throw new TypedDomainError("END_GAME_CONTENT_INVALID", classification.parseStatus);
  const repairs = contentRepairsOf(classification);
  if (repairs.length > 0) log("END_GAME_REPLY_MENDED", { callSiteKey: input.callSiteKey, repairs });
  return Object.freeze({ ...reply, record: Object.freeze({ artifactRef: result.rawArtifactRef, callSiteKey: input.callSiteKey,
    lineage: Object.freeze({ maker: result.maker, model_id: result.model, transport: result.provider, provider_ref: input.maker.providerRef }) }) });
}

/** The writers that may stand in, at most the answer's own number of them, each as `pickBackupStoryteller` would name it after the last. */
function backupWritersOf({ writerBackups, writer, checker }: EndGameCall): readonly StoryBackupCandidate[] {
  const chosen: StoryBackupCandidate[] = [];
  let left = writerBackups.candidates;
  while (chosen.length < ANSWER_BACKUP_POLICY.perSite) {
    const pick = pickBackupStoryteller({ candidates: left, firstRef: writer.providerRef, checkerRef: checker.providerRef, makers: writerBackups.makers,
      sameCompany: writerBackups.sameCompany });
    const next = left.find((candidate) => candidate.providerRef === pick?.providerRef);
    if (next === undefined) break;
    chosen.push(next);
    left = left.filter((candidate) => candidate.providerRef !== next.providerRef && (writerBackups.sameCompany === true || candidate.maker !== next.maker));
  }
  return chosen;
}

/**
 * A finding on `before`, said of `after`: its line is the one with the same words there, when those words stand on exactly one line of each,
 * else none (the repair changed or removed it, or nobody can tell which of two it was). The words are all it goes by.
 */
function onLinesOf(before: EndGameDraft, after: EndGameDraft): (finding: EndGameFinding) => EndGameFinding {
  const textsOf = (draft: EndGameDraft): readonly string[] => draft.parts.flatMap((part) => part.lines.map((line) => line.text));
  const [was, now] = [textsOf(before), textsOf(after)];
  return (finding) => {
    if (finding.line === null) return finding;
    const text = was[Number(finding.line.slice(1)) - 1];
    const once = (texts: readonly string[]): boolean => texts.filter((one) => one === text).length === 1;
    return Object.freeze(text !== undefined && once(was) && once(now) ? { ...finding, line: `L${String(now.indexOf(text) + 1)}` }
      : { ...finding, line: null, wasLine: finding.line });
  };
}

/** How many copied marks code took off the ends of a reply's lines, and how many stand inside a text a person reads. */
type Marks = Readonly<{ removed: number; inside: number }>;
const marksOfReply = (said: unknown, answer: WriterReply): Marks => Object.freeze({
  removed: replyProseFieldsAt(said, ["parts.*.lines.*.text"]).reduce((sum, { text }) => sum + withoutEndMarks(text).removed, 0),
  inside: replyProseFieldsAt(answerOf(answer), END_GAME_PROSE).reduce((sum, { text }) => sum + marksIn(text), 0)
});

type FindingTexts = NonNullable<EndGameFinding["shown"]>;
/** The checker's gap `at` as a person may read it, or null when nothing of it is left. */
const gapForPerson = (reply: CheckReply, at: number, { cut }: Tidied, shown: ShownToAi): FindingTexts | null =>
  findingForPerson({ found: reply.gaps[at]!.gap, why: null }, { found: cut?.has(`gaps.${String(at)}.gap`) === true, why: false }, shown);
/** Only a finding a person reads in other words than the writer does has `shown`. */
const shownWhenOther = (own: FindingTexts, told: FindingTexts | null): Pick<EndGameFinding, "shown"> =>
  (told === null || (told.found === own.found && told.why === own.why) ? {} : { shown: Object.freeze(told) });

/** A writer's reply as the loop holds it: who wrote it and as what, and the writers that failed before it. */
type Draft = Readonly<{ draft: EndGameDraft; update: AnswerUpdateFields | null; record: StoryCallRecord; maker: StoryRoleMaker; backup: boolean;
  failedRefs: readonly string[]; marks: Marks }>;
type Checked = StoryCallRecord & Readonly<{ verdict: StoryLoopVerdict; gaps: readonly EndGameFinding[] }>;

/**
 * THE END GAME IS WRITTEN AND CHECKED (design 2026-12-22, parts 6 and 7), strictly in this order: the WRITER (its backups in turn when it
 * cannot be had: at most `ANSWER_BACKUP_POLICY.perSite`, the main answer's own rule); CODE's checks; the CHECKER (its backups likewise);
 * the ATTACKERS side by side, each reading the same answer and nothing another AI found, and one more where none of them answered and the
 * caller names it (`lastAttacker`); then, only when anything was found, ONE REPAIR by
 * the writer that wrote the draft (another AI when that one is away: `revisionStandIns`), given everything found together; code's checks again; and with `secondReading` the checker ONCE MORE.
 * No other call is ever made: the price shown before Start counts these. The attackers are named by the caller once it is known who wrote.
 *
 * What a failure leaves. No writer: FAILED, and nothing is stored. No checker: the answer goes on unchecked (`checked: false`), since a
 * check of ours never ends paid work; after a dig nothing more is bought either, since a dig's version waits for a reader. An attacker that
 * fails or is refused found nothing. A repair that fails: the first draft, with everything found standing. A second reading that was due and
 * fails: the repaired draft, with code's gaps and with what the checker and the attackers had found, since nobody confirmed that the repair
 * closed it. A stop that ends this copy of the run (`endsCopy`) leaves as it came, from any call. Logs ids, counts and codes only.
 */
export async function writeEndGame(call: EndGameCall): Promise<EndGameWritten> {
  const log: EndGameCall["log"] = (event, detail) => {
    try {
      call.log(event, { runId: call.runId, ...detail });
    } catch {
      // A failing log sink never costs the run its answer.
    }
  };

  const writing = async (step: "WRITE" | "REPAIR", maker: StoryRoleMaker, backup: boolean, failedRefs: readonly string[],
    repair: Readonly<{ draft: EndGameDraft; findings: readonly EndGameFinding[] }> | null, standsIn = false): Promise<Draft> => {
    const schema = (repair === null ? (call.afterDig ? EndGameWriteAfterDigReplySchema : EndGameWriteReplySchema)
      : call.afterDig ? EndGameRepairAfterDigReplySchema : EndGameRepairReplySchema) as unknown as z.ZodType<WriterReply>;
    const shown = shownWith(call.material, repair === null ? null : repair.draft);
    const { value, said, record } = await ask(call, {
      maker, standsIn, callSiteKey: call.keyOf(step, backup), role: "SYNTHESIZER", contract: repair === null ? call.contracts.write : call.contracts.repair,
      own: repair === null ? [] : [field("your_answer", call.textOf(repair.draft)),
        field("findings", JSON.stringify(repair.findings.map((finding) => Object.fromEntries(END_GAME_FINDING_FIELDS.map((name) => [name, finding[name]])))))],
      bound: call.writerBound,
      form: { schema, tidy: (reply, repairs) => tidyWriter(reply, shown, repairs, WRITER_PROSE), issuesOf: (reply) => writerIssues(reply, call, shown), spoken: answerOf }
    }, log);
    return Object.freeze({ draft: draftOf(value), update: call.afterDig ? updateOf(value, call, shown) : null, record, maker, backup, failedRefs,
      marks: marksOfReply(said, value) });
  };

  /* ---- the writer, or a backup writer */
  const firstWriting = async (maker: StoryRoleMaker, failedRefs: readonly string[], write: StoryFirstWrite): Promise<StoryLoopOutcome<Draft>> => {
    try {
      const body = await writing("WRITE", maker, failedRefs.length > 0, failedRefs, null);
      return { outcome: "READY", body, reservation: null, servedRound: 1, laterFailure: null, rounds: [] };
    } catch (error) {
      if (call.endsCopy(error)) throw error;
      write.failed = true;
      write.error = error;
      return { outcome: "FAILED", failureCode: storyFailureCode(error, "WRITE"), cause: storyFailureCause(error), rounds: [] };
    }
  };
  const firstWrite: StoryFirstWrite = { failed: false, error: null };
  const { outcome } = await runWithBackupWriters<Draft>({
    first: await firstWriting(call.writer, [], firstWrite), firstWrite, candidates: backupWritersOf(call), makers: call.writerBackups.makers,
    writerRef: call.writer.providerRef, checkerRef: call.checker.providerRef, step: "END_GAME_WRITE", log, loop: firstWriting,
    // Tries are counted across the run's copies, as the main answer's are: a writer an earlier copy spent goes on to its backups.
    spentEarlier: true, sameCompany: call.writerBackups.sameCompany === true
  });
  if (outcome.outcome === "FAILED") {
    log("END_GAME_WRITE_FAILED", { failureCode: outcome.failureCode, cause: outcome.cause });
    return Object.freeze({ outcome: "FAILED", failureCode: outcome.failureCode, cause: outcome.cause });
  }
  const first = outcome.body;

  /* ---- the checker, or a backup checker */
  const reading = (step: "CHECK" | "CHECK_AGAIN", maker: StoryRoleMaker, backup: boolean, candidate: Draft): Asked<CheckReply, Tidied> => {
    const shown = shownWith(call.material, candidate.draft);
    const changed = candidate.update === null ? [] : call.updateFields?.(candidate.update) ?? [];
    return {
      maker, callSiteKey: call.keyOf(step, backup), role: "EVALUATOR", contract: call.contracts.check,
      own: [field("candidate_answer", call.textOf(candidate.draft)), ...changed], bound: call.checkerBound,
      form: { schema: EndGameCheckReplySchema, tidy: (reply, repairs) => tidyCheck(reply, shown, repairs, step === "CHECK_AGAIN"), spoken: (reply) => reply,
        issuesOf: (reply, mended) => {
          const unread = reply.gaps.flatMap((_gap, at) => (gapForPerson(reply, at, mended, shown) === null ? [issueAt(REPORT_REPLY_ISSUES.refInProse, ["gaps", at, "gap"])] : []));
          return unread.length > 0 ? unread : talkIssues(reply, call.material);
        } }
    };
  };
  const checkWith = (step: "CHECK" | "CHECK_AGAIN", maker: StoryRoleMaker, backup: boolean) =>
    async ({ candidate }: Readonly<{ candidate: Draft }>): Promise<Checked> => {
      const { value, mended, record } = await ask(call, reading(step, maker, backup, candidate), log);
      const shown = shownWith(call.material, candidate.draft);
      const gaps = value.gaps.map((gap, at): EndGameFinding => Object.freeze({ by: "CHECK", line: gap.line, entry: gap.entry, found: gap.gap, why: null,
        change: gap.change, ...shownWhenOther({ found: gap.gap, why: null }, gapForPerson(value, at, mended, shown)) }));
      return { ...record, gaps, verdict: { satisfied: gaps.length === 0, objection: null } };
    };
  /** Who checks now: the planned checker, or the backup that took over, which then reads the repaired answer too. */
  const planned = { maker: call.checker, backup: false } as const;
  let checking: Readonly<{ maker: StoryRoleMaker; backup: boolean }> = planned;
  /** The last check was read back from one that gave it in another's place in an earlier copy: the next text starts from the planned checker. */
  let readBack = false;
  const failedCheckers: string[] = [];
  /** Every AI that failed so far: the writers before the one that wrote, and the checkers. */
  const failed = new Set(first.failedRefs);
  const checks: Checked[] = [];
  /** The checker this very reading is on record with (`EndGameCall.checkHeld`), or null. */
  const onRecord = (step: "CHECK" | "CHECK_AGAIN", candidate: Draft): typeof checking | null => {
    const { checkHeld } = call;
    if (checkHeld === undefined) return null;
    return [{ maker: call.checker, backup: false }, ...call.checkerBackups.candidates.map((maker) => ({ maker, backup: true }))]
      .find(({ maker, backup }) => checkHeld(requestOf(call, reading(step, maker, backup, candidate)).request)) ?? null;
  };
  /** What a checker found, or null when nobody could check. */
  const check = async (step: "CHECK" | "CHECK_AGAIN", round: number, candidate: Draft, backups = true): Promise<readonly EndGameFinding[] | null> => {
    if (readBack) checking = planned;
    const inPlace = checkerOnRecordOf(call.checkerBackups, (maker) => requestOf(call, reading(step, maker, true, candidate)).request);
    readBack = inPlace !== null;
    checking = inPlace === null ? onRecord(step, candidate) ?? checking : { maker: inPlace, backup: true };
    for (;;) {
      try {
        const checked = await checkWith(step, checking.maker, checking.backup)({ candidate });
        checks.push(checked);
        return checked.gaps;
      } catch (error) {
        if (call.endsCopy(error)) throw error;
        log("END_GAME_CHECK_FAILED", { step, reason: storyFailureCause(error), ...refusedFor(error) });
        if (readBack && backups && storyCheckerBackupSignalOf(error) !== null) {
          // The check on record could not be read back: the text is checked as if there were none.
          readBack = false;
          checking = planned;
          continue;
        }
        failed.add(checking.maker.providerRef);
        if (checking.backup) failedCheckers.push(checking.maker.providerRef);
        const signal = storyCheckerBackupSignalOf(error);
        const next = signal === null || !backups ? null : storyBackupCheckerOf<Draft>({
          candidates: call.checkerBackups.candidates, makers: call.checkerBackups.makers, checkerRef: call.checker.providerRef,
          avoidRefs: [...first.failedRefs, ...otherWritersOf([first.maker.providerRef], candidate.maker.providerRef, call.checkerBackups)],
          // A one-company debate's list is asked to its end, where the writer's own model stands, as for its ordinary answer.
          ...(call.checkerBackups.sameCompany === true ? { sameCompany: true } : { limit: ANSWER_BACKUP_POLICY.perSite }),
          step: `END_GAME_${step}`, checkWith: (maker) => checkWith(step, maker, true), log
        })({ round, writerRef: candidate.maker.providerRef, signal, failedRefs: failedCheckers });
        const maker = call.checkerBackups.candidates.find((member) => member.providerRef === next?.providerRef);
        // Nobody left for this reading: a second one starts from the planned checker again, never from a backup that failed.
        checking = maker === undefined ? planned : { maker, backup: true };
        if (maker === undefined) return null;
      }
    }
  };

  /** The first check: asked, or, once the repair is bought, only read back (`EndGameCall.checkOnRecord`). */
  const firstCheck = (): Promise<readonly EndGameFinding[] | null> => {
    const { checkOnRecord } = call;
    if (checkOnRecord === undefined || checkOnRecord.checkerRef === call.checker.providerRef) return check("CHECK", 1, first, checkOnRecord === undefined);
    const backup = [...call.checkerBackups.candidates, ...call.checkerBackups.onRecord?.checkers ?? []]
      .find((member) => member.providerRef === checkOnRecord.checkerRef);
    log("END_GAME_CHECK_NOT_ASKED", { step: "CHECK", readBack: backup !== undefined });
    if (backup === undefined) return Promise.resolve(null);
    checking = { maker: backup, backup: true };
    return check("CHECK", 1, first, false);
  };

  /* ---- the attackers, side by side: none reads what another AI found */
  /** Each seat once, whatever the caller returns: two calls at one key would be a call the price does not count. */
  const attackers = (): readonly EndGameAttacker[] => {
    try {
      return [...new Map(call.attackersFor(first.maker.providerRef, [...failed]).map((attacker) => [attacker.n, attacker])).values()];
    } catch (error) {
      if (call.endsCopy(error)) throw error;
      log("END_GAME_ATTACKERS_FAILED", { reason: storyFailureCause(error) });
      return [];
    }
  };
  const lost: EndGameLostAttack[] = [];
  /** What one attacker found, or null when it gave no answer. */
  const attack = async ({ n, seat }: EndGameAttacker): Promise<readonly EndGameFinding[] | null> => {
    const shown = shownWith(call.material, first.draft);
    const forPerson = ({ found, why }: AttackReply, { cut }: Tidied): FindingTexts | null => (found === null ? null
      : findingForPerson({ found, why }, { found: cut?.has("found") === true, why: cut?.has("why") === true }, shown));
    try {
      const { value, mended } = await ask(call, {
        maker: seat, callSiteKey: call.attackKeyOf(n), role: "EVALUATOR", contract: call.contracts.attack,
        own: [field("candidate_answer", call.textOf(first.draft))], bound: call.checkerBound,
        form: { schema: EndGameAttackReplySchema, tidy: (reply, repairs) => tidyAttack(reply, shown, repairs), spoken: (reply) => reply,
          issuesOf: (reply, tidied) => (reply.found !== null && forPerson(reply, tidied) === null ? [issueAt(REPORT_REPLY_ISSUES.refInProse, ["found"])]
            : talkIssues(reply, call.material)) }
      }, log);
      const { found, why, fix, line } = value;
      return found === null ? [] : [Object.freeze({ by: "ATTACK", line, entry: mended.entry, found, why, change: fix,
        ...shownWhenOther({ found, why }, forPerson(value, mended)) })];
    } catch (error) {
      if (call.endsCopy(error)) throw error;
      log("END_GAME_ATTACK_FAILED", { n, reason: storyFailureCause(error), ...refusedFor(error) });
      lost.push(Object.freeze({ n, providerRef: seat.providerRef, error }));
      return null;
    }
  };
  const lastAttacker = (): EndGameAttacker | null => {
    try {
      return call.lastAttacker?.(first.maker.providerRef, Object.freeze([...lost])) ?? null;
    } catch (error) {
      if (call.endsCopy(error)) throw error;
      log("END_GAME_ATTACKERS_FAILED", { reason: storyFailureCause(error) });
      return null;
    }
  };

  const byCode = call.codeGaps(first.draft);
  const read = await firstCheck();
  const byChecker = read ?? [];
  const answered = (await Promise.all(attackers().map(attack))).filter((found) => found !== null);
  const last = answered.length > 0 ? null : lastAttacker();
  const lastFound = last === null ? null : await attack(last);
  const attacks = lastFound === null ? answered : [lastFound];
  const byAttackers = attacks.flat();
  const findings = [...byCode, ...byChecker, ...byAttackers];
  log("END_GAME_FOUND", { code: byCode.length, checker: byChecker.length, attackers: byAttackers.length, attacked: attacks.length });

  const written = (served: Draft, repaired: boolean, standing: readonly EndGameFinding[],
    secondReading: "RAN" | "NOT_DUE" | "UNAVAILABLE" = "NOT_DUE"): EndGameWritten => {
    const attempt = (served.backup ? 3 : 1) + (repaired ? 1 : 0);
    log("END_GAME_WRITTEN", { attempt, repaired, secondReading, checks: checks.length, standing: standing.length,
      marks_removed: served.marks.removed, marks_inside: served.marks.inside });
    return Object.freeze({ outcome: "WRITTEN", draft: served.draft, update: served.update, standing: Object.freeze([...standing]), checked: checks.length > 0,
      attacked: attacks.length, repaired, secondReading, writerArtifactRef: served.record.artifactRef,
      checkerArtifactRefs: Object.freeze(checks.map((checked) => checked.artifactRef)),
      writerLineage: served.record.lineage, checkerLineage: checks.at(-1)?.lineage ?? null, attempt });
  };
  // A dig's version waits for a reader, so a repair nobody could have read is not bought.
  if (findings.length === 0 || (call.afterDig && read === null)) return written(first, false, findings);

  /* ---- the one repair, by the writer that wrote the draft, or in its place when it cannot be asked */
  let repaired: Draft;
  let left: readonly EndGameFinding[];
  try {
    repaired = await correctedByWhoeverCan({ standIns: call.revisionStandIns, writer: first.maker, round: 2, step: "END_GAME_REPAIR", log,
      checkerRefs: [call.checker.providerRef, checking.maker.providerRef],
      write: (maker, standsIn) => writing("REPAIR", maker, first.backup, first.failedRefs, { draft: first.draft, findings }, standsIn) });
    left = call.codeGaps(repaired.draft);
  } catch (error) {
    if (call.endsCopy(error)) throw error;
    log("END_GAME_REPAIR_FAILED", { reason: storyFailureCause(error), ...refusedFor(error) });
    return written(first, false, findings);
  }
  if (!call.secondReading) return written(repaired, true, left);
  const again = await check("CHECK_AGAIN", 2, repaired);
  return again === null ? written(repaired, true, [...left, ...[...byChecker, ...byAttackers].map(onLinesOf(first.draft, repaired.draft))], "UNAVAILABLE")
    : written(repaired, true, [...left, ...again], "RAN");
}
