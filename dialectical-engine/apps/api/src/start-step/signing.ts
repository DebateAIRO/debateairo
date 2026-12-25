import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import {
  START_PATHS_INVALID, START_PATHS_STALE, startListNosOfMenu, type PurposeAnswer, type SignedStartList, type SignedStartMenu,
  type StartCombineMember, type StartList, type StartMenu, type StartMergeRequest
} from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import type { DebateShapePlanKey } from "@debateai/register";
import type { QuestionLanguageLock } from "../question-language/decider.js";

/**
 * V4 start step, Task 26 (spec 2026-11-03 §4.1 "What is kept, and for how long"; plan Review Focus 1): THE SIGNED
 * REFERENCES. Before Start the lists, the menu, the check at Next and an AI-combined question live on the person's page,
 * not in browser storage and not on the server, signed so they cannot be altered. Each is a stateless token,
 * `base64url(payload).base64url(HMAC-SHA256(key, "debateai:start-step-ref:v1\0" + payload part))`, as the
 * question-language check reference (reference.ts) is.
 *
 * The payload binds the person (a hash of the owner scope), the question line checked at Next (its hash, trimmed), the
 * plan and the settings version, and a hash of what it signs (`h`). It never carries words: the page reads it and holds
 * the words beside it. The check also carries the language lock, less its original line, and a hash of that original
 * (`r`, null when there was no rewrite), and (Task 57d) its reading's try (`y`, last; none in a check signed without one).
 * Intent first (Task 6): a list and a menu also carry the hash of the box material the lists were written from (`b`).
 * A combined question binds its context (the menu or the dig), its members' hash and its own title and question, and no
 * plan or version; one asked on a menu also carries the hash of the question it was written for (`q`; none on one signed without it).
 *
 * Task 26b: no reference has a lifetime, and none carries an expiry (one Task 26 wrote is ignored). The owner's answer
 * Q8 of 4 Nov ("Your rule, no time limit"): suggestions never go out of date by time, and a site update keeps the paths,
 * so the settings version is compared only when the caller gives one. read-d2 and choose-d2: the person may change the
 * question on step 2 and nothing is read again, so the question is compared only when the caller gives one; the refs
 * still carry both, and startRefQuestionOf and startRefVersionOf tell one reading from another.
 *
 * Refusals, each a TypedDomainError whose message is its code: a reference that does not parse, carries a wrong
 * signature, is of another kind, signs other content or another person is START_PATHS_INVALID; one whose plan moved, or
 * whose question, version or original line moved where it is compared, is START_PATHS_STALE. Signatures are compared in
 * constant time.
 */
export type StartStepKey = Readonly<{ bytes: Buffer }>;
/** What every list, menu and check is SIGNED with (a combined question binds the owner only). */
export type StartRefBinding = Readonly<{ ownerScope: string; questionLine: string; planKey: DebateShapePlanKey; settingsVersion: number }>;
/**
 * What is COMPARED when a list, menu or check is verified. `questionLine` null: the question is not compared (it changed
 * on step 2, read-d2). `settingsVersion` null: the version is not compared (the site was updated since Next, answer Q8).
 * The owner, the kind, the content and the signature are always checked, and the plan is always compared.
 */
export type StartRefCheck = Readonly<{ ownerScope: string; questionLine: string | null; planKey: DebateShapePlanKey; settingsVersion: number | null }>;
/**
 * Where a combined question was asked: on the menu before Start, or over a dig's picks. BRIEF: a candidate of a dig's brief, signed by the
 * brief's route for one path of its own (the debate the dig digs and the point dug; its members' hash is `startBriefCandidateHash`).
 * A brief's context names the debate in one of two shapes (`BriefRunWriting`): here as a value only this site can work out (`run`,
 * briefRunOf), and in `BriefContextInClear` as the run itself.
 */
export type StartCombineContext = Readonly<{ kind: "MENU"; menuId: string } | { kind: "DIG"; parentRunId: string }
  // A dig on somebody else's public debate: the debate as a value only this site can work out (startPublicDigContextOf). A reference's
  // payload can be read by whoever holds it, and the run behind a public page is never told.
  | { kind: "PUBLIC_DIG"; dig: string }
  | { kind: "BRIEF"; run: string; place: string }
  // A brief written from the person's private copy of a public debate: the copy, its version, the page change it rests on and the page's
  // text revision beside the debate and point, so its candidates never verify for a public dig, a public brief's never for a dig on the
  // copy, and a copy brief's never after a review changed what the copy shows.
  | { kind: "BRIEF_COPY"; run: string; place: string; publicationRef: string; copyId: string; version: number; restsOnSeq: number; textRevision: number }
  | BriefContextInClear>;
/** A brief's context with the run itself, the only shape the releases before `BriefRunWriting` read. */
export type BriefContextInClear = Readonly<{ kind: "BRIEF"; parentRunId: string; place: string }
  | { kind: "BRIEF_COPY"; parentRunId: string; place: string; publicationRef: string; copyId: string; version: number; restsOnSeq: number; textRevision: number }>;

/**
 * How a dig brief's two references (its signed candidates and its signed lines) name the debate the dig digs. Whoever holds a reference can
 * read its payload, so IN_CLEAR tells the run behind a public page; KEYED tells nobody.
 *
 * Start reads both, always: a page left open while the site changes over holds the shape of the release that gave it. What is WRITTEN is this
 * one setting. A release that reads only IN_CLEAR, when it is put back, refuses one path per candidate from a brief written KEYED (nothing
 * starts, and a new brief starts), and takes such a brief's lines as the person's own words. Once no release that writes IN_CLEAR can come
 * back and no page of one is open, that shape can go.
 */
export type BriefRunWriting = "IN_CLEAR" | "KEYED";
export const BRIEF_RUN_WRITING: BriefRunWriting = "KEYED";

type Kind = "CHECK" | "LIST" | "MENU" | "COMBINE";
type LockWithoutOriginal = Omit<QuestionLanguageLock, "originalQuestionLine">;
/**
 * `b` (intent first, plan 2026-12-21, Task 6): on a list and a menu, the hash of the box material the lists were written from
 * (startBoxHashOf); absent on a check, and on every list and menu signed before it existed.
 */
type BoundPayload = Readonly<{ v: 1; t: "CHECK" | "LIST" | "MENU"; o: string; q: string; p: string; s: number; h: string; b?: string }>;
/**
 * `j`: how the question check judged the line at Next. PUBLIC_TEXT when it was judged as text that will be public (with the subjects
 * kept for public text); absent when it was judged as every other line, as every check signed before it existed.
 */
type CheckPayload = BoundPayload & Readonly<{ l: LockWithoutOriginal; r: string | null; y?: string; j?: "PUBLIC_TEXT" }>;
type CombinePayload = Readonly<{ v: 1; t: "COMBINE"; o: string; c: string; m: string; h: string; q?: string; k?: string }>;
/** A dig brief's own lines (`w`, one hash each), bound to the person and to the debate and point the brief was written for (`c`). */
/**
 * `s`: the brief's lines by their place in a dig's question (`DigBriefSlots`, each a line's hash), signed only for a brief written from the
 * public page itself; absent on any other.
 */
type BriefWordsPayload = Readonly<{ v: 1; t: "BRIEF_WORDS"; o: string; c: string; h: string; w: readonly string[]; a: number;
  s?: Readonly<{ g: string; n: readonly string[]; q: readonly (readonly string[])[]; c: string; r: boolean; p?: string }> }>;
type Payload = BoundPayload | CheckPayload | CombinePayload | BriefWordsPayload;

type RefusalCode = typeof START_PATHS_INVALID | typeof START_PATHS_STALE;
const refuse = (code: RefusalCode): never => {
  throw new TypedDomainError(code, code);
};
const sha = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const ownerOf = (scope: string): string => sha(`start-step-owner:${scope}`).slice(0, 32);
const questionOf = (line: string): string => sha(line.trim());
const mac = (key: StartStepKey, payloadPart: string): Buffer =>
  createHmac("sha256", key.bytes).update(`debateai:start-step-ref:v1\0${payloadPart}`, "utf8").digest();

/**
 * HKDF-SHA-256 over a server secret the API already loads (the blind-index key, as the question-language key is), with
 * this purpose's own salt and label, so the root is never itself the HMAC key and no other purpose's key equals this one.
 */
export function startStepKeyFrom(root: Uint8Array): StartStepKey {
  if (root.byteLength < 32) throw new TypedDomainError("START_STEP_KEY_ROOT_INVALID", "START_STEP_KEY_ROOT_INVALID");
  return Object.freeze({ bytes: Buffer.from(hkdfSync("sha256", root, Buffer.from("debateai:start-step:v1"), Buffer.from("start-step-ref-v1"), 32)) });
}

/** A per-process key: the practice tool (one process) and tests only. */
export function newStartStepKey(): StartStepKey {
  return Object.freeze({ bytes: randomBytes(32) });
}

/**
 * JSON with every object's keys sorted (UTF-16 code unit order) at every depth, arrays in order, no spaces; members
 * that are undefined are left out, as JSON.stringify leaves them. Plain data only: anything else is a TypeError.
 */
export function startCanonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("START_CANONICAL_JSON_INVALID");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => item === undefined ? "null" : startCanonicalJson(item)).join(",")}]`;
  if (typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const record = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record).filter((name) => record[name] !== undefined).sort();
    return `{${keys.map((name) => `${JSON.stringify(name)}:${startCanonicalJson(record[name])}`).join(",")}}`;
  }
  throw new TypeError("START_CANONICAL_JSON_INVALID");
}

const contentHash = (value: unknown): string => sha(startCanonicalJson(value));

/** The members of a combined question, as one hash whatever their order: sorted by (viewpoint id, pick number, question). */
export function startMembersHash(members: readonly StartCombineMember[]): string {
  const sorted = [...members].sort((a, b) => compare(a.viewpoint_id ?? "", b.viewpoint_id ?? "")
    || (a.pick_no ?? 0) - (b.pick_no ?? 0) || compare(a.question, b.question));
  return contentHash(sorted.map((member) => ({ viewpoint_id: member.viewpoint_id, pick_no: member.pick_no, title: member.title, question: member.question })));
}
const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/**
 * The texts of a combined question made only of a dig's picks, as one hash whatever their order and numbers: a pick's number is only its
 * place on the page, and changes when a card before it is unticked. Null when a member is anything else, or for fewer than two; and when a
 * member came with a title: a pick has none, so its words were given to the AI by whoever sent them, and Start could not see them here.
 */
export function startPickTextsHash(members: readonly StartCombineMember[]): string | null {
  if (members.length < 2 || members.some((member) => member.viewpoint_id !== null || member.pick_no === null || member.title !== null)) return null;
  return contentHash({ pick_texts: members.map((member) => member.question).sort(compare) });
}

/**
 * The members' hash a brief's candidate is signed with: its number and the brief's whole list of candidates, in order, so a candidate
 * verifies only beside the very list it was written in (one brief), never with one of another brief's.
 */
export function startBriefCandidateHash(candidates: readonly string[], candidateNo: number): string {
  return contentHash({ brief_candidates: candidates.map((candidate) => candidate.trim()), candidate_no: candidateNo });
}

function seal(key: StartStepKey, payload: Payload): string {
  const payloadPart = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${payloadPart}.${mac(key, payloadPart).toString("base64url")}`;
}

function bound(t: BoundPayload["t"], b: StartRefBinding, h: string): BoundPayload {
  return { v: 1, t, o: ownerOf(b.ownerScope), q: questionOf(b.questionLine), p: b.planKey, s: b.settingsVersion, h };
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
/** A try's shape: 64 lower-case hex characters (0165's). */
const isTry = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The payload of a well-formed reference this key signed, of whatever kind, or null; never throws. */
function payloadOf(key: StartStepKey, ref: unknown): Payload | null {
  if (typeof ref !== "string") return null;
  const parts = ref.split(".");
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") return null;
  const given = Buffer.from(parts[1]!, "base64url");
  const wanted = mac(key, parts[0]!);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  // Task 26b: no `e` is required; one a Task 26 reference carries is ignored.
  if (!isRecord(value) || value.v !== 1 || !isText(value.o) || !isText(value.h)) return null;
  if (value.t === "COMBINE") return isText(value.c) && isText(value.m) && (value.q === undefined || isText(value.q)) ? value as Payload : null;
  if (value.t === "BRIEF_WORDS") return isText(value.c) && Array.isArray(value.w) && value.w.every(isText) && isWhole(value.a) ? value as Payload : null;
  if (value.t !== "CHECK" && value.t !== "LIST" && value.t !== "MENU") return null;
  if (!isText(value.q) || !isText(value.p) || !isWhole(value.s)) return null;
  if (!(value.b === undefined || (value.t !== "CHECK" && isText(value.b)))) return null;
  if (value.t === "CHECK" && (!isRecord(value.l) || !(value.r === null || isText(value.r)) || !(value.y === undefined || isTry(value.y))
    || !(value.j === undefined || value.j === "PUBLIC_TEXT"))) return null;
  return value as Payload;
}

/** The payload of a reference of `kind` this key signed, or START_PATHS_INVALID. */
function opened(key: StartStepKey, ref: unknown, kind: Kind): Payload {
  const payload = payloadOf(key, ref);
  return payload !== null && payload.t === kind ? payload : refuse(START_PATHS_INVALID);
}

/**
 * The checks of a list, menu or check, in order: content and owner (INVALID), then the plan, and the question and the
 * version where they are compared (STALE). Nothing expires.
 */
function assertBound(payload: BoundPayload, h: string, c: StartRefCheck): void {
  if (payload.h !== h || payload.o !== ownerOf(c.ownerScope)) refuse(START_PATHS_INVALID);
  if (payload.p !== c.planKey) refuse(START_PATHS_STALE);
  if (c.questionLine !== null && payload.q !== questionOf(c.questionLine)) refuse(START_PATHS_STALE);
  if (c.settingsVersion !== null && payload.s !== c.settingsVersion) refuse(START_PATHS_STALE);
}

/**
 * The check at Next: the language lock the lists were written under, bound to the line checked and (after a rewrite) its original.
 * Task 57d: `tryRef`, the reading's try (newStartTryRef), rides inside it as its last member, so every later call of the reading and its
 * Start name the same try; one of any other shape is never signed (a TypeError, START_TRY_REF_INVALID). `judgedAsPublicText`: the line
 * was judged as text that will be public, so Start may rely on that judgement for an ask whose text goes public.
 */
export function signStartCheck(key: StartStepKey, b: StartRefBinding & Readonly<{
  lock: QuestionLanguageLock; originalQuestionLine: string | null; tryRef?: string; judgedAsPublicText?: boolean;
}>): string {
  if (b.tryRef !== undefined && !isTry(b.tryRef)) throw new TypeError("START_TRY_REF_INVALID");
  const { originalQuestionLine: _original, ...lock } = b.lock;
  void _original;
  const payload: CheckPayload = { ...bound("CHECK", b, contentHash(lock)), l: lock,
    r: b.originalQuestionLine === null ? null : questionOf(b.originalQuestionLine), ...(b.tryRef === undefined ? {} : { y: b.tryRef }),
    ...(b.judgedAsPublicText === true ? { j: "PUBLIC_TEXT" as const } : {}) };
  return seal(key, payload);
}

/**
 * The lock signed at Next. `originalQuestionLine`: the ask's original line (a string), none (null), or undefined to skip
 * the original's check (a merge, a combine or a fit carries no original); the lock then names no original. A given
 * original must be the one signed (null for none), else START_PATHS_STALE, whether or not the question is compared.
 */
export function verifyStartCheck(key: StartStepKey, b: StartRefCheck & Readonly<{
  ref: string; originalQuestionLine: string | null | undefined;
}>): QuestionLanguageLock {
  const payload = opened(key, b.ref, "CHECK") as CheckPayload;
  assertBound(payload, contentHash(payload.l), b);
  const original = b.originalQuestionLine;
  if (original !== undefined && (original === null ? null : questionOf(original)) !== payload.r) return refuse(START_PATHS_STALE);
  return Object.freeze({ ...payload.l, originalQuestionLine: original === undefined || original === null ? null : original.trim() });
}

/**
 * Intent first (plan 2026-12-21, Task 6): THE BOX MATERIAL's hash (`b`), the same hash as startQuestionHashOf's (sha256 of UTF-8, hex): the
 * box line, trimmed, and each answer's `question`, `answer`, `assumed`, `result` and `brief`, in order. The lists written from it and the
 * menu merged from them carry it, so one merge only joins lists written for the same answers.
 */
export function startBoxHashOf(boxLine: string, answers: readonly PurposeAnswer[]): string {
  return sha(startCanonicalJson({ box_line: boxLine.trim(), answers: answers.map((answer) => [answer.question, answer.answer, answer.assumed === true,
    answer.result === true, answer.brief ?? null]) }));
}
/** A list's or a menu's `b`, when it has one. */
const boxMember = (boxHash: string | null | undefined): Readonly<{ b?: string }> => boxHash === null || boxHash === undefined ? {} : { b: boxHash };
/** The `b` a list or menu reference this key signed carries; null for one that carries none (or any other string). */
export function startBoxHashOfRef(key: StartStepKey, ref: string): string | null {
  const payload = payloadOf(key, ref);
  return payload === null || (payload.t !== "LIST" && payload.t !== "MENU") ? null : (payload as BoundPayload).b ?? null;
}

/** `boxHash` (Task 6): the box material's hash the list was written from (startBoxHashOf); none for a list of no box material. */
export function signStartList(key: StartStepKey, b: StartRefBinding & Readonly<{ list: StartList; boxHash?: string | null }>): string {
  return seal(key, { ...bound("LIST", b, contentHash(b.list)), ...boxMember(b.boxHash) });
}

export function verifyStartList(key: StartStepKey, b: StartRefCheck & Readonly<{ signed: SignedStartList }>): StartList {
  assertBound(opened(key, b.signed.ref, "LIST") as BoundPayload, contentHash(b.signed.list), b);
  return b.signed.list;
}

/** `boxHash` (Task 6): the `b` of the lists the menu was merged from. */
export function signStartMenu(key: StartStepKey, b: StartRefBinding & Readonly<{ menu: StartMenu; boxHash?: string | null }>): string {
  return seal(key, { ...bound("MENU", b, contentHash(b.menu)), ...boxMember(b.boxHash) });
}

export function verifyStartMenu(key: StartStepKey, b: StartRefCheck & Readonly<{ signed: SignedStartMenu }>): StartMenu {
  assertBound(opened(key, b.signed.ref, "MENU") as BoundPayload, contentHash(b.signed.menu), b);
  return b.signed.menu;
}

/**
 * The question hash (`q`, sha256 of the trimmed line) a well-formed check, list or menu reference this key signed
 * carries: equal for every reference of one reading. Null for a combined question's reference, a tampered one or any
 * other string; never throws.
 */
export function startRefQuestionOf(key: StartStepKey, ref: string): string | null {
  const payload = payloadOf(key, ref);
  return payload === null || payload.t === "COMBINE" || payload.t === "BRIEF_WORDS" ? null : payload.q;
}

/**
 * V4 start step, Task 39e (saved questions spec 2026-11-04 §5): the question hash (`q`) a check, list or menu reference carries for
 * `line` (sha256 of the trimmed line), so a saved reading's line is shown to be the one its references were signed for.
 */
export function startQuestionHashOf(line: string): string {
  return questionOf(line);
}

/** The settings version (`s`) such a reference was signed under; null for any other string, as startRefQuestionOf. */
export function startRefVersionOf(key: StartStepKey, ref: string): number | null {
  const payload = payloadOf(key, ref);
  return payload === null || payload.t === "COMBINE" || payload.t === "BRIEF_WORDS" ? null : payload.s;
}

/*
 * V4 start step, Task 57c (the owner's 5 Nov answer Q20 A and its follow-up: a failed question gives back its path-list charge): THE TRY a
 * call before Start is charged to, so Start can give the try's charges to its debate and 0165 gives them back if it fails. Task 57d (the
 * owner's 6 Nov answer, card "Privacy": "Random id"): one reading's try is a random id, minted once when the reading's planner starts (the
 * same words from the same person within the ten minutes share that planner, so they are the same reading and share its try), carried
 * inside the signed check, and read back from it by the merge, a combine on its menu, the fit and Start. Nothing made from the question's
 * words is ever a try, so 0165 stores no fingerprint of a question. A page that names its question or its dig box by a random id of its own
 * (the contract's before_start_id) has that id's try instead (startTryRefOfId), which its clarifying questions, its brief and Start name too;
 * from a page that sends none, a combine over a dig's picks is charged to the dig's parent.
 * 64 lower-case hex characters (0165's shape).
 */
const tryOf = (key: StartStepKey, part: string): string =>
  createHmac("sha256", key.bytes).update(`debateai:start-step-try:v1\0${part}`, "utf8").digest("hex");

/** A new reading's try: 32 random bytes, never made from anything the person wrote. */
export function newStartTryRef(): string {
  return randomBytes(32).toString("hex");
}

/**
 * The try of a question or a dig box its page named by a random id: the same for every call and Start that send the id, and one person's
 * alone, so an id somebody else saw names nothing of theirs.
 */
export function startTryRefOfId(key: StartStepKey, input: Readonly<{ ownerScope: string; id: string }>): string {
  return tryOf(key, `${ownerOf(input.ownerScope)}\0id:${input.id.toLowerCase()}`);
}

/** Whether a check this key signed was judged at Next as text that will be public; false for any other check or string. Never throws. */
export function startCheckJudgedAsPublicText(key: StartStepKey, ref: string): boolean {
  const payload = payloadOf(key, ref);
  return payload !== null && payload.t === "CHECK" && (payload as CheckPayload).j === "PUBLIC_TEXT";
}

/** The try a check this key signed for this person carries; null for a check that names none, another person's, or any other string. */
export function startTryRefOfCheck(key: StartStepKey, ownerScope: string, ref: string): string | null {
  const payload = payloadOf(key, ref);
  if (payload === null || payload.t !== "CHECK" || payload.o !== ownerOf(ownerScope)) return null;
  return (payload as CheckPayload).y ?? null;
}

/** The try a combine over a dig's picks is charged to when its page names no box: the person's dig of that parent debate. */
export function startDigTryRefOf(key: StartStepKey, input: Readonly<{ ownerScope: string; parentRunId: string }>): string {
  return tryOf(key, `${ownerOf(input.ownerScope)}\0dig:${input.parentRunId}`);
}

/** What a combined question of a dig on somebody else's public debate is bound to: this person's dig of that debate. */
export function startPublicDigContextOf(key: StartStepKey, input: Readonly<{ ownerScope: string; parentRunId: string }>): StartCombineContext {
  return Object.freeze({ kind: "PUBLIC_DIG", dig: createHmac("sha256", key.bytes)
    .update(`debateai:start-step-public-dig:v1\0${ownerOf(input.ownerScope)}\0${input.parentRunId}`, "utf8").digest("hex") });
}
/**
 * The debate a dig brief was written for, as a KEYED reference carries it: the same for one person and one debate, different for any other, and
 * telling nobody the run (a keyed hash, never the id or a plain hash of it).
 */
export function briefRunOf(key: StartStepKey, input: Readonly<{ ownerScope: string; parentRunId: string }>): string {
  return createHmac("sha256", key.bytes).update(`debateai:start-step-brief-run:v1\0${ownerOf(input.ownerScope)}\0${input.parentRunId.toLowerCase()}`, "utf8")
    .digest("hex").slice(0, 32);
}

const combineWords = (title: string, question: string): string => sha(`${title}\0${question}`);

/**
 * A combined question, bound to its context, its members and its own words (Task 33 reads it as AI_COMBINED). `questionLine`: the
 * question it was written for, on a menu; it lets the words of paths that are all the person's own outlive the menu.
 * `pickTextsHash` (`startPickTextsHash`): of a dig's picks, their texts without their numbers; it lets the words outlive a renumbering.
 */
export function signStartCombine(key: StartStepKey, b: Readonly<{
  ownerScope: string; context: StartCombineContext; membersHash: string; title: string; question: string; questionLine?: string;
  pickTextsHash?: string | null;
}>): string {
  const payload: CombinePayload = { v: 1, t: "COMBINE", o: ownerOf(b.ownerScope), c: startCanonicalJson(b.context), m: b.membersHash,
    h: combineWords(b.title, b.question), ...(b.questionLine === undefined ? {} : { q: questionOf(b.questionLine) }),
    ...(b.pickTextsHash === undefined || b.pickTextsHash === null ? {} : { k: b.pickTextsHash }) };
  return seal(key, payload);
}

/**
 * The members are the signed ones by their hash, or, for a dig's picks, by their texts (`pickTextsHash`), under whatever numbers. `inClear`:
 * the same context in the brief's other shape (`BriefRunWriting`), for a brief's candidate only.
 */
export function verifyStartCombine(key: StartStepKey, b: Readonly<{
  ownerScope: string; context: StartCombineContext; inClear?: BriefContextInClear; membersHash: string; pickTextsHash?: string | null; title: string; question: string; ref: string;
}>): void {
  const payload = opened(key, b.ref, "COMBINE") as CombinePayload;
  const contexts = [b.context, ...(b.inClear === undefined ? [] : [b.inClear])].map(startCanonicalJson);
  const sameMembers = payload.m === b.membersHash || (typeof b.pickTextsHash === "string" && payload.k === b.pickTextsHash);
  if (!contexts.includes(payload.c) || !sameMembers || payload.h !== combineWords(b.title, b.question)) {
    refuse(START_PATHS_INVALID);
  }
  if (payload.o !== ownerOf(b.ownerScope)) refuse(START_PATHS_INVALID);
}

/**
 * The same on whatever menu it was signed, for paths that are ALL the person's own (the caller sees to that): such paths name nothing of
 * a menu, so the words written for them hold when the list of paths is written again. The person, the question (`questionHash`, as
 * startQuestionHashOf gives it), the members and the words are the signed ones, else START_PATHS_INVALID; one signed without its
 * question, or over a dig, never passes.
 */
export function verifyStartCombineOfOwnPaths(key: StartStepKey, b: Readonly<{
  ownerScope: string; questionHash: string; membersHash: string; title: string; question: string; ref: string;
}>): void {
  const payload = opened(key, b.ref, "COMBINE") as CombinePayload;
  if (payload.o !== ownerOf(b.ownerScope) || payload.q === undefined || payload.q !== b.questionHash || !payload.c.startsWith('{"kind":"MENU",')
    || payload.m !== b.membersHash || payload.h !== combineWords(b.title, b.question)) refuse(START_PATHS_INVALID);
}

/**
 * A merge's request: its check (no original: the merge carries none), every list, and the menu so far. Every pre-Start
 * call sends the line read at Next, so the question is compared; the settings version is not compared with the active
 * one (answer Q8), but every list and the prior menu must carry the check's (one reading), else START_PATHS_STALE.
 * `readingVersion` is the check's version, which the merge signs its menu with. A list number sent twice, or a late list
 * the prior menu already holds, is START_PATHS_INVALID. Intent first (Task 6): every list and the prior menu carry one `b` (one box
 * material: the same answers), else START_PATHS_STALE; `boxHash` is that `b` (null for lists of no box material), which the merge signs its
 * menu with.
 */
export function verifyStartMergeRequest(key: StartStepKey, input: Readonly<{
  ownerScope: string; questionLine: string; planKey: DebateShapePlanKey; request: StartMergeRequest;
}>): Readonly<{ lock: QuestionLanguageLock; lists: readonly StartList[]; prior: StartMenu | null; readingVersion: number; boxHash: string | null }> {
  const check: StartRefCheck = { ownerScope: input.ownerScope, questionLine: input.questionLine, planKey: input.planKey, settingsVersion: null };
  const lock = verifyStartCheck(key, { ...check, ref: input.request.check_ref, originalQuestionLine: undefined });
  const lists = input.request.lists.map((signed) => verifyStartList(key, { ...check, signed }));
  const prior = input.request.prior_menu === undefined ? null : verifyStartMenu(key, { ...check, signed: input.request.prior_menu });
  const readingVersion = startRefVersionOf(key, input.request.check_ref) ?? refuse(START_PATHS_INVALID);
  const refs = [...input.request.lists.map((signed) => signed.ref), ...(input.request.prior_menu === undefined ? [] : [input.request.prior_menu.ref])];
  if (refs.some((ref) => startRefVersionOf(key, ref) !== readingVersion)) refuse(START_PATHS_STALE);
  const boxHash = startBoxHashOfRef(key, refs[0]!);
  if (refs.some((ref) => startBoxHashOfRef(key, ref) !== boxHash)) refuse(START_PATHS_STALE);
  const numbers = lists.map((list) => list.list_no);
  if (new Set(numbers).size !== numbers.length) refuse(START_PATHS_INVALID);
  if (prior !== null) {
    const held = new Set(startListNosOfMenu(prior));
    if (numbers.some((no) => held.has(no))) refuse(START_PATHS_INVALID);
  }
  return Object.freeze({ lock, lists: Object.freeze(lists), prior, readingVersion, boxHash });
}

/**
 * Intent first (plan 2026-12-21, Task 6): the check a lists post carries, verified as a merge's is (the line read at Next compared, the
 * version not, no original), for this person and plan: its lock, the try it carries, and the settings version it was signed under (the
 * lists are signed with it, so they merge with the check). A check that names no try (signed before tries existed) cannot charge the
 * lists to the reading's try: START_PATHS_STALE, so the page checks again.
 */
export function verifyStartListsCheck(key: StartStepKey, input: Readonly<{ ownerScope: string; questionLine: string; planKey: DebateShapePlanKey;
  ref: string }>): Readonly<{ lock: QuestionLanguageLock; tryRef: string; readingVersion: number }> {
  const lock = verifyStartCheck(key, { ownerScope: input.ownerScope, questionLine: input.questionLine, planKey: input.planKey, settingsVersion: null,
    ref: input.ref, originalQuestionLine: undefined });
  const tryRef = startTryRefOfCheck(key, input.ownerScope, input.ref) ?? refuse(START_PATHS_STALE);
  const readingVersion = startRefVersionOf(key, input.ref) ?? refuse(START_PATHS_INVALID);
  return Object.freeze({ lock, tryRef, readingVersion });
}

/**
 * The person's private copy of a public debate a dig brief was written from: which copy, its version, the page change it rests on, and the
 * page's text revision when it was written (a review that changes what the copy shows makes the brief out of date).
 */
export type BriefCopyScope = Readonly<{ copyId: string; version: number; restsOnSeq: number; textRevision: number }>;

/**
 * The debate and point a dig brief was written for: what its own lines are signed with, beside the person. `publicationRef`: the public
 * page the debate was on when the brief was written (null: it was private), so a brief written for a private debate never vouches for a
 * dig of it once it is public. `copy`: the brief was written from the person's private copy of that page (absent: from the page itself or
 * the person's own debate), so a copy's brief never vouches for a public dig, and a public brief never for a dig on the copy.
 */
export type BriefWordsBinding = Readonly<{ ownerScope: string; parentRunId: string; place: string; publicationRef: string | null; copy?: BriefCopyScope }>;
const briefWordsContextWith = (b: BriefWordsBinding, debate: Readonly<{ run: string } | { parentRunId: string }>): string =>
  startCanonicalJson({ kind: "BRIEF_WORDS", ...debate, place: b.place, publicationRef: b.publicationRef,
    ...(b.copy === undefined ? {} : { copy: { copyId: b.copy.copyId, version: b.copy.version, restsOnSeq: b.copy.restsOnSeq, textRevision: b.copy.textRevision } }) });
const briefWordsContext = (key: StartStepKey, b: BriefWordsBinding): string => briefWordsContextWith(b, { run: briefRunOf(key, b) });
/** The same with the run itself (`BriefRunWriting`). */
const briefWordsContextInClear = (b: BriefWordsBinding): string => briefWordsContextWith(b, { parentRunId: b.parentRunId });
/** One line's hash, as a brief's lines are signed and compared: its words exactly, nothing closed up. */
export const briefLineHash = (line: string): string => sha(`brief-line:${line}`).slice(0, 32);
/**
 * How long a brief's signed lines vouch for a dig's question: one sitting, with room to spare. The candidate paths a brief signs carry no
 * time (suggestions never go out of date); these say what is not the person's, so they are held to what the person just read.
 */
export const BRIEF_WORDS_LIFETIME_MS = 12 * 60 * 60_000;
/** A reference signed this far ahead of the server's clock is still read (clocks of two processes differ a little). */
const BRIEF_WORDS_CLOCK_SKEW_MS = 5 * 60_000;

/**
 * A dig brief's own lines, as the page may write them into the dig's question (its goal question, its notes for the debaters, and each
 * offered answer as the sentence the page writes it in), signed for this person, this debate, this point and the page it was on, with the
 * time it was signed. Nothing is kept on the server and no word rides the reference, only a hash of each line: at Start the server can
 * tell a line of the question that is the brief's word for word (an AI's, which the person left as it was) from one the person wrote.
 */
export function signDigBriefWords(key: StartStepKey, b: BriefWordsBinding, lines: readonly string[], now: Date, slots?: DigBriefSlotLines,
  writing: BriefRunWriting = BRIEF_RUN_WRITING): string {
  // A brief written from a private copy never carries its lines by place: a dig on a copy may hold earlier private text, so nothing it
  // signs may ever vouch that nothing was typed.
  if (b.copy !== undefined && slots !== undefined) throw new TypeError("BRIEF_COPY_SLOTS");
  const hashes = [...new Set(lines.map(briefLineHash))];
  const context = writing === "KEYED" ? briefWordsContext(key, b) : briefWordsContextInClear(b);
  const payload: BriefWordsPayload = { v: 1, t: "BRIEF_WORDS", o: ownerOf(b.ownerScope), c: context, h: sha(hashes.join(",")), w: hashes,
    a: now.getTime(), ...(slots === undefined ? {} : { s: { g: briefLineHash(slots.goal), n: slots.notes.map(briefLineHash),
      q: slots.answers.map((offered) => offered.map(briefLineHash)), c: briefCandidatesHash(slots.candidates), r: slots.reviewed,
      ...(slots.pageMark === null ? {} : { p: slots.pageMark }) } }) };
  return seal(key, payload);
}

/**
 * A brief's lines by the place a dig's question holds each in, as the page writes them (apps/ui/lib/v4/askText.ts briefParts): its goal
 * question first; then at most one offered answer of each of its questions, in their order; then one of its notes for the debaters. Beside
 * them, the brief's candidates (the only paths of one path per candidate that this brief vouches for) and whether the public page it was
 * written from had been changed after a review (`changed_after_review`), so a brief written before a review never vouches after one. Of a
 * page so changed, `pageMark` says which page it was (`briefPageMarkOf`), so a brief written between two reviews never vouches after the
 * second; null: the page was not changed, or its mark could not be read, and then the brief vouches for no changed page.
 */
export type DigBriefSlotLines = Readonly<{ goal: string; notes: readonly string[]; answers: readonly (readonly string[])[]; candidates: readonly string[];
  reviewed: boolean; pageMark: string | null }>;
/** The same as a reference carries them: each line as its hash (`briefLineHash`), the candidates as one hash (`briefCandidatesHash`). */
export type DigBriefSlots = Readonly<{ goal: string; notes: readonly string[]; answers: readonly (readonly string[])[]; candidates: string; reviewed: boolean;
  pageMark: string | null }>;
/**
 * What a public page shows by reference (its corrections, and the digs, reports and main answer on it) as one short hash; null when it could
 * not be read. A review step that corrects or takes something out changes it; so does a dig that lands, and the brief is then only judged.
 */
export const briefPageMarkOf = (mark: Readonly<{ corrections: string; pieces: readonly string[] }> | null): string | null =>
  mark === null ? null : sha(`brief-page:${JSON.stringify([mark.corrections, [...mark.pieces].sort()])}`).slice(0, 32);
/** A brief's whole list of candidates as one hash: each trimmed, in order. */
export const briefCandidatesHash = (candidates: readonly string[]): string => briefLineHash(JSON.stringify(candidates.map((candidate) => candidate.trim())));

/**
 * The slots a brief's reference carries, when it is this key's, of this person, debate, point and page, signed within its lifetime, and
 * written from the public page; null for anything else, and always for a dig on a private copy (`b.copy`). Never throws.
 */
export function digBriefSlotsOf(key: StartStepKey, b: BriefWordsBinding, ref: unknown, now: Date): DigBriefSlots | null {
  if (b.copy !== undefined || digBriefLineHashes(key, b, ref, now) === null) return null;
  const slots = (payloadOf(key, ref) as BriefWordsPayload | null)?.s;
  if (!isRecord(slots) || !isText(slots.g) || !Array.isArray(slots.n) || !slots.n.every(isText) || !Array.isArray(slots.q)
    || !slots.q.every((offered) => Array.isArray(offered) && offered.every(isText)) || !isText(slots.c) || typeof slots.r !== "boolean") return null;
  return Object.freeze({ goal: slots.g, notes: Object.freeze([...slots.n]), answers: Object.freeze(slots.q.map((offered) => Object.freeze([...offered]))),
    candidates: slots.c, reviewed: slots.r, pageMark: isText(slots.p) ? slots.p : null });
}

/**
 * The line hashes a brief's reference carries, when it is this key's, of this person, debate, point and page, and signed within its
 * lifetime; null for anything else (a reference that does not verify is never a refusal: every line of the question then counts as the
 * person's). Never throws.
 */
export function digBriefLineHashes(key: StartStepKey, b: BriefWordsBinding, ref: unknown, now: Date): ReadonlySet<string> | null {
  const payload = payloadOf(key, ref);
  if (payload === null || payload.t !== "BRIEF_WORDS") return null;
  const words = payload as BriefWordsPayload;
  const age = now.getTime() - words.a;
  if (!Number.isFinite(age) || age > BRIEF_WORDS_LIFETIME_MS || age < -BRIEF_WORDS_CLOCK_SKEW_MS) return null;
  return words.o === ownerOf(b.ownerScope) && [briefWordsContext(key, b), briefWordsContextInClear(b)].includes(words.c) ? new Set(words.w) : null;
}
