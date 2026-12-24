import { createHash, randomBytes, randomUUID } from "node:crypto";
import { costEnvelopeDay, languageCheckChargeMicros, type AskClarifyChargeEntry } from "@debateai/budget";
import {
  AskClarifyResponseSchema, ClarifyOutcomeQuestionSchema, ClarifyRestatementSchema, WEB_CONTRACT_LIMITS, type AskClarifyEarlier, type AskClarifyResponse,
  type ClarifyOutcomeQuestion, type ClarifyQuestion, type ClarifyRestatement, type ClarifyRestatementPart
} from "@debateai/contract";
import {
  ASK_CLARIFY_SEALED_CONTRACTS, ASK_CLARIFY_V2_CONTRACT_ID, ASK_CLARIFY_V3_CONTRACT_ID, ASK_CLARIFY_V4_CONTRACT_ID, ASK_CLARIFY_V5_CONTRACT_ID, framedAskClarify
} from "@debateai/judgement";
import {
  ANTHROPIC_MESSAGES_BASE_URL, ANTHROPIC_MESSAGES_PATH, PREVIEW_ANTHROPIC_MESSAGES_URL, appendFramedRejection, decodeModelJson, type PromptContract,
  type PromptPacket
} from "@debateai/providers";
import { exhaustive, type FundingBasis } from "@debateai/kernel";
import type { QuestionLanguageFastCheck, QuestionLanguagePolicy } from "@debateai/register";
import { hostedLanguageCheckPrice, type QuestionLanguagePaidRoute } from "./question-language/boot.js";
import type { FastCheckTransport } from "./question-language/fast-check.js";
import type { BeforeStartLinks, MadeFor } from "./start-step/before-start.js";
import { anthropicFastCheckTransport, type FastCheckUsage } from "./question-language/transport.js";

/**
 * DYNAMIC STEP 2 (plan 2026-10-31-r22-owner-changes decisions 29 and 31): one small Haiku call, before any debate exists, that writes the clarifying
 * questions for the ask page. The page never waits on it past a bound and never fails because of it: every failure here is the NONE answer, and the
 * page then shows no questions, only the person's own-words boxes.
 *
 * Money: the call counts in the person's quota. No run exists yet, so it has its own record (0144): one row naming the person, the cost and the time,
 * beside a run-less ledger row that keeps it in the site's day. The windows, a team member's grant and the team's one limit all read it. The caller
 * asks first whether the pool is empty: empty, no call. Every call is recorded from the vendor's real counts, or the projected maximum when a hosted
 * call may have been billed without readable counts; on the preview the gate settles the money and a refused send costs nothing, so only real counts.
 * Each paid call's charge id is reserved for the person first (0171), on the request's own connection while its session is live, so the record after the
 * call, which 0171 made the system login's alone (main.ts's site X32), names the person whatever became of the session meanwhile (a sign-out, a
 * step-up's new token); a reservation the database refuses (the session is not the person's any more) means no further call for this request. A record or a reservation that cannot be written stops the calls until a restart
 * (never spend unrecorded). The database keeps the grant a team member's call names only when it is that person's own and was running when the call was
 * reserved, and otherwise records the call on the person's own plan, refusing nothing. A reservation names its person for an hour: every call is recorded
 * well within that, as the deadline below aborts the call (a hosted send it cuts short is recorded at once, at the projected maximum), the pool waits
 * 5 s at most for a connection and production ends a statement at 30 s. The reservations no charge took (a refused, skipped or abandoned call) go with the next
 * reservations, or with the hourly sweep below, which the API runs outside any request.
 *
 * Privacy: nothing here logs the question, the reply or the suggestions, only codes. Nothing is written to a database or a file but the money rows. The
 * cache below lives in this process's memory for minutes and is keyed by a hash under a per-process key, so it can never answer one person with
 * another's words.
 *
 * The limits are the register's abuseLimits row (R22 decision 18): a guard against a stuck page, not a quota. Per person, per process. A request takes
 * its one call from them as soon as it would make one, and keeps it whatever stops the call after (a refused reservation, a day-pot skip, a vendor's
 * refusal): giving it back would leave the limits no bound on a page that loops.
 */

/** The server's bound on the whole step, retries included. The page gives up a little after it (V4 ASK_CLARIFY_PAGE_WAIT_MS). */
const ASK_CLARIFY_DEADLINE_MS = 8_000;

/** What the call is sent with. A price of zero: `hostedLanguageCheckPrice` takes the reviewed provider table's, and refuses a model off it. */
export const ASK_CLARIFY_MODEL_SETTINGS: QuestionLanguageFastCheck = Object.freeze({
  provider: "anthropic",
  model: "claude-haiku-5-5",
  effort: "low",
  timeoutMs: ASK_CLARIFY_DEADLINE_MS,
  // Four questions with four answers at the contract's lengths, in a script of long tokens, with low thinking's room.
  maxOutputTokens: 2_000,
  priceMicrosUsdPerMillionTokens: Object.freeze({ input: 0, output: 0 })
});

/**
 * Intent first (plan 2026-12-21, Task 3, fix round 1): what a call asked with version 5 is sent with: the same, with room for the outcome
 * question, whose answers each carry a brief of one sentence. Only version 5 has it, so a call asked with an older version sends, and
 * at most is charged for, what it did before.
 */
export const ASK_CLARIFY_V5_MODEL_SETTINGS: QuestionLanguageFastCheck = Object.freeze({ ...ASK_CLARIFY_MODEL_SETTINGS, maxOutputTokens: 2_800 });

/** The ledger's code for the call: names no person. 0144's writer refuses any other shape. */
export const ASK_CLARIFY_SPEND_REF = "ask-clarify:anthropic:claude-haiku-5-5" as const;

/**
 * The route table's input (question-language/boot.ts decides PREVIEW, HOSTED or NONE, one decision for every call before a debate). The route
 * reads only `fastCheck`; the instruction is the sealed contract's, never this row's.
 */
export const ASK_CLARIFY_ROUTE_POLICY: QuestionLanguagePolicy = Object.freeze({
  kind: "QUESTION_LANGUAGE_POLICY", version: 1, fastCheck: ASK_CLARIFY_MODEL_SETTINGS, instruction: "Not read: the route takes the model settings only."
});

/**
 * A transport that reports one call's cost in tokens to `onUsage`. `settings`: what the call is sent with, after the version it is asked
 * with (ASK_CLARIFY_MODEL_SETTINGS when left out).
 */
export type AskClarifyTransportFor = (onUsage: (usage: FastCheckUsage) => Promise<void>, settings?: QuestionLanguageFastCheck) => FastCheckTransport;

/**
 * The transports of a route. Local mode has no paid AI (NONE, reason LOCAL_MODE), so its page shows no questions, as the language check makes no call
 * there. Preview: the guarded fetch through the Anthropic gate, no key; only the vendor's real counts reach the person's quota (a send the guarded
 * fetch refused cost nothing, and would otherwise read as a projected maximum). Hosted: the support target's key and the day-pot gate, as the language check.
 */
export function askClarifyTransportFor(route: QuestionLanguagePaidRoute): AskClarifyTransportFor | null {
  switch (route.kind) {
    case "NONE": return null;
    case "PREVIEW": return (onUsage, settings = ASK_CLARIFY_MODEL_SETTINGS) => anthropicFastCheckTransport({ fetch: route.fetch,
      url: PREVIEW_ANTHROPIC_MESSAGES_URL, credential: undefined, settings, onUsage: async (usage) => { if (!usage.projected) await onUsage(usage); } });
    case "HOSTED": return (onUsage, settings = ASK_CLARIFY_MODEL_SETTINGS) => anthropicFastCheckTransport({ fetch,
      url: `${ANTHROPIC_MESSAGES_BASE_URL}${ANTHROPIC_MESSAGES_PATH}`, credential: route.credential, settings, onUsage, beforeSend: route.beforeSend });
    default: return exhaustive(route);
  }
}

const WINDOWS = Object.freeze({ hourMs: 3_600_000, dayMs: 86_400_000 });
/** A repeat of the same text within this time is answered from memory. */
const CACHE = Object.freeze({ ttlMs: 10 * 60_000, entries: 2_000 });
/** The tables' bound: past it the oldest person is forgotten, which can only give them a fresh limit. */
const PEOPLE_MAX = 20_000;

export type AskClarifyFallback = "RATE_LIMITED" | "DEADLINE" | "TRANSPORT" | "UNREADABLE" | "RECORD_DOWN" | "REQUEST_OWNER_MISMATCH";

export interface AskClarifyPort {
  /**
   * `funding`: what funds this person now (the room's answer); a team member's call names its grant. V4 start step, Task 76d (read-f1):
   * `earlier`, the questions shown for an earlier wording and the person's answers, framed only once version 2 is sealed. It never
   * changes which reply is reused: the same person's same line within the cache's time is the same reading. `madeFor`: the question the
   * call is made for, recorded with its charge; it changes no reply either, and a reply reused is no call and no charge.
   * Intent first (plan 2026-12-21, Task 3): `withOutcome`, the page asks for the outcome question; the call is then asked with version 5
   * when that is sealed, and the reply may carry `outcome` and `harm`. Without it, today's call and reply. A reading asked one way is never
   * reused for the other.
   */
  read(ownerRef: string, questionLine: string, funding: FundingBasis | null, madeFor: MadeFor, earlier?: AskClarifyEarlier | null,
    withOutcome?: boolean): Promise<AskClarifyResponse>;
  /**
   * The same person's same line, asked the same way (`withOutcome`), while it is still being read or its reply is kept: that reply. NONE
   * otherwise; no AI is ever asked.
   */
  joined?(ownerRef: string, questionLine: string, withOutcome?: boolean): Promise<AskClarifyResponse>;
}

const NONE: AskClarifyResponse = Object.freeze({ source: "NONE" });
/** A refusal every later record would meet too latches at once; any other failure after this many in a row. */
const RECORD_LATCHING_CODES: ReadonlySet<string> = new Set(["42501", "42883", "23514"]);
const RECORD_FAILURES_IN_A_ROW = 3;
/**
 * The security review's 0171 (F5): the reservation refuses, with 42501, an owner that is not the account of the live session the request's connection
 * presents. Only this request meets that (its session ended, or a step-up replaced its token, before the call was sent), never the next person's, so it
 * neither latches the breaker nor counts towards it. Refused before the first call, the request makes no paid call and shows no questions; refused before
 * the re-ask, there is no second call, and the first call's reading, reserved while the session was live and charged to the person, stands as for any
 * other failed re-ask. Either way the request has taken its one call from the person's limits, as every request that reaches a call does (a day-pot
 * skip or a vendor's refusal too): only a request whose session ended or was replaced after it was authenticated meets a refusal, and the next request
 * with that token is refused before this route, so it costs the person at most one call per session. Giving the call back would leave the limits no
 * bound on a page that loops while the API and the database disagree about a session (a clock apart at the session's absolute expiry, say).
 * Any other refusal of the reservation, a charge id another owner holds among them (23505, which only an id-reuse bug meets), is a reservation that
 * failed: the breaker counts it, and latches at once only for a code every later one would meet too.
 */
const REQUEST_OWNER_MISMATCH = "REQUEST_OWNER_MISMATCH";

/**
 * V4 start step, Task 76d: how a reply is read, after the version the call was asked with (createAskClarify's gate). "v2": its sentences,
 * its place mark and its care question are read only under version 2 or later; under version 1 a reply is read as version 1's, whatever it
 * carries. Design Document v2 (16b): "v3", version 2 and the sentence that says the question back, read only under version 3, and under
 * version 4 (version 3's words and form with the form of address), which is what the API asks with today. Version 2 was never sealed by
 * itself, and "v1" and "v2" are asked only over a list a test stands in. Intent first (plan 2026-12-21, Task 3): "v5", version 3's reading
 * and the outcome question with the harm mark, asked only when the page asks for the outcome question.
 */
export type AskClarifyVersion = "v1" | "v2" | "v3" | "v5";
/** The versions whose replies carry the phrases, the assumed answers and the sentence that says the question back. */
const restates = (version: AskClarifyVersion): boolean => version === "v3" || version === "v5";

/** Version 3: what a question says inside the sentence: one phrase per kept answer, and the place of the answer the AI assumed. */
type Slot = Readonly<{ phrases: readonly string[]; assumed: number }>;
type ReadQuestion = Readonly<{ question: ClarifyQuestion; slot: Slot | null }>;
/** A question the sentence may name: by its number in the AI's own list ("1", "2", "3"), or "purpose", "cares" or (version 5) "outcome". */
type About = number | "purpose" | "cares" | "outcome";
type Asked = ReadonlyMap<string, Readonly<{ about: About; slot: Slot | null }>>;
/** Version 5: `outcome` after the harm rule, and `harm`, the reply's mark (true only when it says exactly `true`). Null and false before it. */
type Reading = Readonly<{
  questions: readonly ClarifyQuestion[]; purpose: ClarifyQuestion | null; cares: ClarifyQuestion | null; restatement: ClarifyRestatement | null;
  outcome: ClarifyOutcomeQuestion | null; harm: boolean;
}>;
/** Version 5's outcome question as code read it: the contract's question, and the phrases for its kept answers when they are all usable. */
export type OutcomeRead = Readonly<{
  text: string; answers: readonly string[]; sentences: readonly string[]; briefs: readonly (string | null)[]; phrases?: readonly string[]; assumed?: number;
}>;

/** One line of AI text within `max` characters, or null. A copied placeholder ("<a short answer>") is no answer. */
function lineOf(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const line = value.replace(/\s+/gu, " ").trim();
  if (line.length === 0 || line.length > max || (line.startsWith("<") && line.endsWith(">"))) return null;
  return line;
}

/**
 * A usable question, at most the contract's answers, repeats dropped, or null (too few answers left, or no text). Version 2 (Task 76d):
 * with its sentences, each kept with its own answer (a repeat goes with its sentence); all or none, so a list of another length, or one
 * sentence that is no usable line, leaves the answers as today's pairs. Version 3 (16b): and what the question says inside the sentence
 * (`slot`), all or none too: one phrase for each answer the AI wrote, each kept answer's a usable line, and the number of the answer it
 * assumes (1 for the first), which must be an answer that was kept. The phrases and the assumed place follow the kept answers.
 */
function questionOf(value: unknown, version: AskClarifyVersion): ReadQuestion | null {
  if (typeof value !== "object" || value === null) return null;
  const { text, answers, sentences, phrases, assumed } = value as { text?: unknown; answers?: unknown; sentences?: unknown; phrases?: unknown; assumed?: unknown };
  const asked = lineOf(text, WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars);
  if (asked === null || !Array.isArray(answers)) return null;
  const written: readonly unknown[] | null = version !== "v1" && Array.isArray(sentences) && sentences.length === answers.length ? sentences : null;
  const worded: readonly unknown[] | null = restates(version) && Array.isArray(phrases) && phrases.length === answers.length ? phrases : null;
  const seen = new Set<string>();
  const kept: string[] = [];
  /** Where each kept answer stood in the AI's list. */
  const places: number[] = [];
  const said: (string | null)[] = [];
  for (const [at, answer] of answers.entries()) {
    const line = lineOf(answer, WEB_CONTRACT_LIMITS.clarifyAnswerMaxChars);
    const key = line?.toLocaleLowerCase();
    if (line === null || key === undefined || seen.has(key)) continue;
    seen.add(key);
    kept.push(line);
    places.push(at);
    said.push(written === null ? null : lineOf(written[at], WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars));
    if (kept.length === WEB_CONTRACT_LIMITS.clarifyAnswersMax) break;
  }
  if (kept.length < WEB_CONTRACT_LIMITS.clarifyAnswersMin) return null;
  const sentencesKept = said.filter((sentence): sentence is string => sentence !== null);
  const question = { text: asked, answers: kept, ...(written !== null && sentencesKept.length === kept.length ? { sentences: sentencesKept } : {}) };
  return { question, slot: slotOf(worded, assumed, places) };
}

/** Version 3: a question's phrases for its kept answers and the kept place of the answer the AI assumed, or null (see questionOf). */
function slotOf(phrases: readonly unknown[] | null, assumed: unknown, places: readonly number[]): Slot | null {
  if (phrases === null || typeof assumed !== "number" || !Number.isInteger(assumed)) return null;
  const at = places.indexOf(assumed - 1);
  const lines = places.map((place) => lineOf(phrases[place], WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars));
  if (at < 0 || !lines.every((line): line is string => line !== null)) return null;
  return { phrases: lines, assumed: at };
}

/**
 * Intent first (plan 2026-12-21, Task 3): version 5's outcome question, or null when code cannot use it (the block is dropped, the other
 * questions stand). Read as a question (questionOf: one line each, repeats dropped, cut to the contract's answers), and all or none: one
 * usable sentence and one brief per answer the AI wrote, a brief being one line within a purpose line's length (line breaks become one
 * space, as in every text of the reply) or null for a judgement; each kept answer keeps its own sentence and brief. `assumed` (counted from
 * 1, among the kept answers) is left out when it names no kept answer, and `phrases` when they are not one usable line per answer: the
 * question stands without them. What is returned always passes the contract's outcome question, phrases aside.
 */
export function outcomeOf(value: unknown): OutcomeRead | null {
  if (typeof value !== "object" || value === null) return null;
  const { text, answers, sentences, briefs, phrases, assumed } = value as {
    text?: unknown; answers?: unknown; sentences?: unknown; briefs?: unknown; phrases?: unknown; assumed?: unknown
  };
  const asked = lineOf(text, WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars);
  if (asked === null || !Array.isArray(answers) || !Array.isArray(sentences) || !Array.isArray(briefs)
    || sentences.length !== answers.length || briefs.length !== answers.length) return null;
  const seen = new Set<string>();
  const kept: string[] = [];
  /** Where each kept answer stood in the AI's list. */
  const places: number[] = [];
  for (const [at, answer] of answers.entries()) {
    const line = lineOf(answer, WEB_CONTRACT_LIMITS.clarifyAnswerMaxChars);
    const key = line?.toLocaleLowerCase();
    if (line === null || key === undefined || seen.has(key)) continue;
    seen.add(key);
    kept.push(line);
    places.push(at);
    if (kept.length === WEB_CONTRACT_LIMITS.clarifyAnswersMax) break;
  }
  if (kept.length < WEB_CONTRACT_LIMITS.clarifyAnswersMin) return null;
  const said = places.map((place) => lineOf(sentences[place], WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars));
  const briefed = places.map((place) => briefs[place] === null ? null : lineOf(briefs[place], WEB_CONTRACT_LIMITS.purposeLineMaxChars));
  if (!said.every((sentence): sentence is string => sentence !== null) || places.some((place, at) => briefs[place] !== null && briefed[at] === null)) {
    return null;
  }
  const at = typeof assumed === "number" && Number.isInteger(assumed) ? places.indexOf(assumed - 1) : -1;
  const question = { text: asked, answers: kept, sentences: said, briefs: briefed, ...(at < 0 ? {} : { assumed: at + 1 }) };
  if (!ClarifyOutcomeQuestionSchema.safeParse(question).success) return null;
  const worded = Array.isArray(phrases) && phrases.length === answers.length
    ? places.map((place) => lineOf(phrases[place], WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars)) : null;
  return Object.freeze({ ...question, ...(worded !== null && worded.every((line): line is string => line !== null) ? { phrases: worded } : {}) });
}

/**
 * The harm rule (intent first, Task 3), in code: on a question where acting on a wrong answer could harm the person, the answer assumed is
 * never one that asks for a thing to be written out (an answer with a brief). It moves to the first answer whose brief is null, and when
 * every answer has a brief none is assumed. Without the mark, or with an assumed judgement, the question stands as read.
 */
function harmRuled(outcome: OutcomeRead, harm: boolean): OutcomeRead {
  if (!harm || outcome.assumed === undefined || outcome.briefs[outcome.assumed - 1] === null) return outcome;
  const { assumed: _moved, ...rest } = outcome;
  const judgement = outcome.briefs.indexOf(null);
  return Object.freeze(judgement < 0 ? rest : { ...rest, assumed: judgement + 1 });
}

/**
 * Version 3 (Design Document v2, 16b): the AI's one-line sentence, with a marked place ("{1}", "{purpose}") for each question it
 * depends on, as the reply's `restatement`: the plain words between the places as they stand, spaces included, and for each place
 * its question's part. All or none: a place that names no kept question, or one without usable phrases and an assumed answer, a
 * second place for one question, a brace that marks no place, plain words past a part's length, a copied placeholder or no text
 * at all, and there is no sentence. The questions never depend on it.
 */
function restatementOf(value: unknown, asked: Asked): ClarifyRestatement | null {
  if (typeof value !== "string") return null;
  const line = value.replace(/\s+/gu, " ").trim();
  if (line.length === 0 || (line.startsWith("<") && line.endsWith(">"))) return null;
  const parts: ClarifyRestatementPart[] = [];
  const used = new Set<string>();
  // Split on the places: the pieces at even places are plain words, the others a place's name.
  for (const [at, piece] of line.split(/\{([^{}]*)\}/u).entries()) {
    if (at % 2 === 0) {
      if (piece.length === 0) continue;
      if (/[{}]/u.test(piece) || piece.length > WEB_CONTRACT_LIMITS.clarifyRestatementTextMaxChars) return null;
      parts.push({ text: piece });
      continue;
    }
    const name = piece.trim();
    const place = asked.get(name);
    if (place === undefined || place.slot === null || used.has(name)) return null;
    used.add(name);
    parts.push({ about: place.about, phrases: [...place.slot.phrases], assumed: place.slot.assumed });
  }
  const restatement = ClarifyRestatementSchema.safeParse({ parts });
  return restatement.success ? restatement.data : null;
}

/**
 * The reply as code can read it (the slip order's first step): prose or fences around the JSON, a bad question dropped, a long list cut. Null: nothing readable.
 * Version 2 (Task 76d): the sentences, the place mark on the first question that carries it (a question of the AI's own, never the purpose
 * or the care question) and the care question, dropped when its words repeat another question's (the page keys answers by a question's words).
 * Version 3 (16b): and the sentence that says the question back (restatementOf), over the questions that were kept.
 * Version 5 (intent first, Task 3): and the outcome question (outcomeOf, dropped when its words repeat another question's) after the harm
 * rule (harmRuled), and the harm mark. A place for it in the sentence takes its assumed answer after the rule (counted there from 0), so
 * the two always agree; with none assumed, the place has no answer to show and the sentence is dropped, as for any unusable place.
 */
export function readAskClarifyReply(text: string, version: AskClarifyVersion = "v1"): Reading | null {
  const decoded = decodeModelJson(text);
  if (!decoded.ok || typeof decoded.value !== "object" || decoded.value === null) return null;
  const { questions, purpose, cares, restatement, outcome, harm } = decoded.value as {
    questions?: unknown; purpose?: unknown; cares?: unknown; restatement?: unknown; outcome?: unknown; harm?: unknown
  };
  if (!Array.isArray(questions) && purpose === undefined && (version === "v1" || cares === undefined) && (version !== "v5" || outcome === undefined)) {
    return null;
  }
  const purposeRead = questionOf(purpose, version);
  const asked = new Map<string, Readonly<{ about: About; slot: Slot | null }>>();
  if (purposeRead !== null) asked.set("purpose", { about: "purpose", slot: purposeRead.slot });
  const seen = new Set<string>(purposeRead === null ? [] : [purposeRead.question.text.toLocaleLowerCase()]);
  const kept: ClarifyQuestion[] = [];
  let placed = false;
  for (const [at, item] of (Array.isArray(questions) ? questions : []).entries()) {
    const read = questionOf(item, version);
    if (read === null || seen.has(read.question.text.toLocaleLowerCase())) continue;
    seen.add(read.question.text.toLocaleLowerCase());
    const where = version !== "v1" && !placed && (item as { about_place?: unknown }).about_place === true;
    if (where) placed = true;
    // The sentence names a question by its number in the AI's own list; the reply's part names its place among the kept ones.
    asked.set(String(at + 1), { about: kept.length, slot: read.slot });
    kept.push(where ? { ...read.question, about_place: true } : read.question);
    if (kept.length === WEB_CONTRACT_LIMITS.clarifyQuestionsMax) break;
  }
  const caresRead = version === "v1" ? null : questionOf(cares, version);
  const caresKept = caresRead === null || seen.has(caresRead.question.text.toLocaleLowerCase()) ? null : caresRead;
  if (caresKept !== null) {
    asked.set("cares", { about: "cares", slot: caresKept.slot });
    seen.add(caresKept.question.text.toLocaleLowerCase());
  }
  const harmSaid = version === "v5" && harm === true;
  const outcomeRead = version === "v5" ? outcomeOf(outcome) : null;
  const outcomeKept = outcomeRead === null || seen.has(outcomeRead.text.toLocaleLowerCase()) ? null : harmRuled(outcomeRead, harmSaid);
  let outcomeQuestion: ClarifyOutcomeQuestion | null = null;
  if (outcomeKept !== null) {
    const { phrases, ...question } = outcomeKept;
    outcomeQuestion = Object.freeze({ ...question, answers: [...question.answers], sentences: [...question.sentences], briefs: [...question.briefs] });
    asked.set("outcome", { about: "outcome", slot: phrases === undefined || outcomeKept.assumed === undefined ? null
      : { phrases, assumed: outcomeKept.assumed - 1 } });
  }
  return Object.freeze({ questions: Object.freeze(kept), purpose: purposeRead?.question ?? null, cares: caresKept?.question ?? null,
    restatement: restates(version) ? restatementOf(restatement, asked) : null, outcome: outcomeQuestion, harm: harmSaid });
}

/**
 * The rest of the slip order (owner 2026-10-12): code reads the reply; a reply with no purpose question, or nothing readable, is asked again once
 * with a code and a path only. The owner's middle step, a smaller follow-up, saves nothing here: the whole reply is smaller than the turn it would
 * resend. If the second try still has no purpose question, the first try's other questions are kept.
 * Task 76d: `later`, the sealed version 2 or version 3 contract the call is asked with (null while only version 1 is sealed); with it,
 * `earlier` is framed and the reply read as that version's. Without it, version 1's packet, byte for byte, whatever `earlier` says.
 * 16b: a sentence code cannot use is no slip: it is never asked for again (the reading it came with stands, without it). Intent first
 * (Task 3): nor is a missing or unusable outcome question.
 */
async function readWithRecovery(questionLine: string, earlier: AskClarifyEarlier | null, later: PromptContract | null, version: AskClarifyVersion,
  transport: FastCheckTransport, signal: AbortSignal): Promise<Reading | null> {
  const packet: PromptPacket = framedAskClarify(questionLine, later === null ? {} : { contract: later, ...(earlier === null ? {} : { earlier }) });
  const first = readAskClarifyReply(await transport({ packet, signal }), version);
  if (first?.purpose !== null && first?.purpose !== undefined) return first;
  const again = appendFramedRejection(packet, first === null
    ? { code: "ASK_CLARIFY_REPLY_UNREADABLE", path: "reply" }
    : { code: "ASK_CLARIFY_PURPOSE_MISSING", path: "purpose" });
  let second: Reading | null;
  try {
    second = readAskClarifyReply(await transport({ packet: again, signal }), version);
  } catch (failure) {
    if (first === null || (first.questions.length === 0 && first.cares === null && first.outcome === null)) throw failure;
    return first;
  }
  return second?.purpose !== null && second !== null ? second : second !== null && second.questions.length >= (first?.questions.length ?? 0) ? second : first;
}

/** The version a read is asked with: its sealed contract (null: version 1's packet), how its reply is read, and what the call is sent with. */
type Asking = Readonly<{ later: PromptContract | null; version: AskClarifyVersion; settings: QuestionLanguageFastCheck }>;

export function createAskClarify(deps: Readonly<{
  /** The register's abuseLimits row: enough for a person who edits their question, little for a page reloaded in a loop. */
  limits: Readonly<{ perHour: number; perDay: number }>;
  /** Null: this deployment has no paid AI for it (local mode, no gate, no key, no writer). */
  transportFor: AskClarifyTransportFor | null;
  /** The one writer (0144), on the system login since 0171 (main.ts's site X32). A failure stops the calls; it never fails the page. */
  record: (entry: AskClarifyChargeEntry) => Promise<void>;
  /** Before each paid call, on the request's connection: the charge id it will be recorded under, reserved for the person (0171). */
  reserve: (entry: Readonly<{ spendId: string; ownerRef: string }>) => Promise<void>;
  /** Called as a reading that names its try begins; what it returns, once a call of it has its charge written (start-step/before-start.ts). */
  making?: BeforeStartLinks["making"];
  clock: () => Date;
  report: (line: Readonly<{ event: string; code: string }>) => void;
  deadlineMs?: number;
  newId?: () => string;
  /**
   * V4 start step, Task 76d: the sealed contracts of the call (ASK_CLARIFY_SEALED_CONTRACTS: versions 1, 3, 4 and 5); a test stands in
   * another list. A read whose page asks for the outcome question (intent first, Task 3) is asked with version 5 when that is on the list.
   * Any other read, and that one when version 5 is not on the list, is asked with version 4 (version 3 and the form of address) when that
   * is on the list, else with version 3 (version 2 and the sentence, Design Document v2 16b) when that is, else with version 2 when that
   * is, else with version 1.
   */
  sealed?: readonly PromptContract[];
}>): AskClarifyPort {
  const deadlineMs = deps.deadlineMs ?? ASK_CLARIFY_DEADLINE_MS;
  const sealed = deps.sealed ?? ASK_CLARIFY_SEALED_CONTRACTS;
  // Version 4 (version 3's words and form, with the form of address), sealed; read exactly as version 3.
  const latest = sealed.find((contract) => contract.contractId === ASK_CLARIFY_V4_CONTRACT_ID)
    ?? sealed.find((contract) => contract.contractId === ASK_CLARIFY_V3_CONTRACT_ID)
    ?? sealed.find((contract) => contract.contractId === ASK_CLARIFY_V2_CONTRACT_ID) ?? null;
  const today: Asking = Object.freeze({ later: latest, version: latest === null ? "v1"
    : latest.contractId === ASK_CLARIFY_V3_CONTRACT_ID || latest.contractId === ASK_CLARIFY_V4_CONTRACT_ID ? "v3" : "v2",
  settings: ASK_CLARIFY_MODEL_SETTINGS });
  // Intent first (Task 3): version 5 (version 4's words and the outcome question), only for a page that asks for the outcome question.
  const fifth = sealed.find((contract) => contract.contractId === ASK_CLARIFY_V5_CONTRACT_ID);
  const withOutcome: Asking = fifth === undefined ? today : Object.freeze({ later: fifth, version: "v5", settings: ASK_CLARIFY_V5_MODEL_SETTINGS });
  const cacheKey = randomBytes(32);
  const cache = new Map<string, Readonly<{ at: number; answer: AskClarifyResponse }>>();
  /**
   * V4 start step, Task 28 (ask-f9, read-f13): the reads still waiting on their AI, under the cache's key. A second read of the same line
   * by the same person while the first runs gets the first's answer: one AI call, counted once, and no call taken from the limits.
   */
  const running = new Map<string, Promise<AskClarifyResponse>>();
  const calls = new Map<string, number[]>();
  const newId = deps.newId ?? randomUUID;
  let recordDown = false;
  let recordFailures = 0;
  /** A record or a reservation that failed: the breaker counts it, and latches at once for a refusal every later one would meet too. */
  const recordFailed = (failure: unknown): void => {
    const code = typeof failure === "object" && failure !== null && "code" in failure ? String(failure.code) : "";
    recordFailures += 1;
    if (RECORD_LATCHING_CODES.has(code) || recordFailures >= RECORD_FAILURES_IN_A_ROW) recordDown = true;
  };
  /**
   * One call's cost, under the id reserved for it, counted in the person's quota. Never throws: a failed record is one code line, and the breaker.
   * `settings`: what the call was sent with, after the version it was asked with (Task 10: its price and model are read there).
   */
  const charge = async (spendId: string, ownerRef: string, funding: FundingBasis | null, { tryRef }: MadeFor, usage: FastCheckUsage,
    settings: QuestionLanguageFastCheck): Promise<void> => {
    try {
      const price = hostedLanguageCheckPrice(settings.priceMicrosUsdPerMillionTokens, settings.model, usage.inputTokens);
      await deps.record(Object.freeze({ spendId, ownerRef, providerRef: ASK_CLARIFY_SPEND_REF, chargedOn: costEnvelopeDay(deps.clock()),
        chargeMicros: languageCheckChargeMicros(usage, price), inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
        grant: funding?.kind === "INTERNAL" ? Object.freeze({ grantId: funding.grantId, grantEventId: funding.grantEventId }) : null,
        tryRef }));
      recordFailures = 0;
    } catch (failure) {
      recordFailed(failure);
      deps.report({ event: "api.ask_clarify.charge_unrecorded", code: "RECORD_DOWN" });
    }
  };
  const fallback = (code: AskClarifyFallback): AskClarifyResponse => {
    deps.report({ event: "api.ask_clarify.none", code });
    return NONE;
  };
  /** Takes one call from the person's limits, or says none is left. */
  const admitted = (ownerRef: string, now: number): boolean => {
    const recent = (calls.get(ownerRef) ?? []).filter((at) => now - at < WINDOWS.dayMs);
    if (recent.length >= deps.limits.perDay || recent.filter((at) => now - at < WINDOWS.hourMs).length >= deps.limits.perHour) {
      calls.set(ownerRef, recent);
      return false;
    }
    recent.push(now);
    calls.delete(ownerRef);
    calls.set(ownerRef, recent);
    if (calls.size > PEOPLE_MAX) calls.delete(calls.keys().next().value!);
    return true;
  };
  /**
   * One read's AI call and answer (the cache keeps an AI answer for CACHE.ttlMs). A read joined while this one runs (Task 28) is the same person's, and
   * shares this read's one call and its reservation, made on the connection of the request that started it; if that request's session was refused, the
   * read answers no questions, and the joined request with it, which costs a page its questions for that wording and nothing else.
   */
  const readOnce = async (transportFor: AskClarifyTransportFor, key: string, now: number, ownerRef: string, questionLine: string,
    funding: FundingBasis | null, earlier: AskClarifyEarlier | null, { tryRef }: MadeFor, asking: Asking): Promise<AskClarifyResponse> => {
    const { later, version } = asking;
    if (recordDown) return fallback("RECORD_DOWN");
    if (!admitted(ownerRef, now)) return fallback("RATE_LIMITED");
    // Every call of this reading is of the Start that comes while it runs, the second try of an unreadable reply too, also when that begins after it.
    const written = tryRef === null ? undefined : deps.making?.(tryRef);
    /** What stopped a call before it was sent, if anything: this request's own refusal, or the record's failure. */
    const unsent: { code: "REQUEST_OWNER_MISMATCH" | "RECORD_DOWN" | null } = { code: null };
    // Each paid call (the slip order may make two, one after the other) under its own charge id, reserved before it is sent and charged by it after.
    const transport: FastCheckTransport = async (input) => {
      const spendId = newId();
      try {
        await deps.reserve(Object.freeze({ spendId, ownerRef }));
      } catch (failure) {
        if (failure instanceof Error && failure.message === REQUEST_OWNER_MISMATCH) unsent.code = REQUEST_OWNER_MISMATCH;
        else {
          unsent.code = "RECORD_DOWN";
          recordFailed(failure);
        }
        throw failure;
      }
      return transportFor(async (usage) => {
        await charge(spendId, ownerRef, funding, { tryRef }, usage, asking.settings);
        await written?.();
      }, asking.settings)(input);
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadlineMs);
    const abandoned = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("ASK_CLARIFY_DEADLINE")), { once: true });
    });
    try {
      const reading = await Promise.race([readWithRecovery(questionLine, earlier, later, version, transport, controller.signal), abandoned]);
      if (reading === null || (reading.purpose === null && reading.questions.length === 0 && reading.cares === null && reading.outcome === null)) {
        return fallback("UNREADABLE");
      }
      // Version 5: the outcome question and the harm mark only add to the reply; under the others both are absent, and the reply is today's.
      const questions = { source: "AI", questions: reading.questions, ...(reading.purpose === null ? {} : { purpose: reading.purpose }),
        ...(reading.cares === null ? {} : { cares: reading.cares }), ...(reading.outcome === null ? {} : { outcome: reading.outcome }),
        ...(reading.harm ? { harm: true } : {}) };
      // 16b: the sentence only adds to the reply. One the AI got wrong, or one the contract refuses, is left out and the questions answered.
      const restated = reading.restatement === null ? null : AskClarifyResponseSchema.safeParse({ ...questions, restatement: reading.restatement });
      if (restates(version) && restated?.success !== true) deps.report({ event: "api.ask_clarify.restatement_none", code: "RESTATEMENT_UNUSABLE" });
      const answer = restated?.success === true ? restated.data : AskClarifyResponseSchema.parse(questions);
      cache.set(key, Object.freeze({ at: now, answer }));
      if (cache.size > CACHE.entries) cache.delete(cache.keys().next().value!);
      return answer;
    } catch {
      return fallback(unsent.code ?? (controller.signal.aborted ? "DEADLINE" : "TRANSPORT"));
    } finally {
      clearTimeout(timer);
    }
  };
  // Intent first (Task 3): the version asked is part of the key, so a reading asked one way never answers a read asked the other.
  const keyOf = (ownerRef: string, questionLine: string, asking: Asking): string =>
    createHash("sha256").update(cacheKey).update(ownerRef).update("\0").update(questionLine).update("\0")
      .update(asking.later?.contractId ?? "v1").digest("base64url");
  return Object.freeze({
    async joined(ownerRef: string, questionLine: string, outcomeAsked?: boolean): Promise<AskClarifyResponse> {
      const key = keyOf(ownerRef, questionLine, outcomeAsked === true ? withOutcome : today);
      const known = cache.get(key);
      if (known !== undefined && deps.clock().getTime() - known.at < CACHE.ttlMs) return known.answer;
      return running.get(key) ?? NONE;
    },

    async read(ownerRef: string, questionLine: string, funding: FundingBasis | null, madeFor: MadeFor, earlier?: AskClarifyEarlier | null,
      outcomeAsked?: boolean): Promise<AskClarifyResponse> {
      const transportFor = deps.transportFor;
      if (transportFor === null) return NONE;
      const now = deps.clock().getTime();
      const asking = outcomeAsked === true ? withOutcome : today;
      const key = keyOf(ownerRef, questionLine, asking);
      const known = cache.get(key);
      if (known !== undefined && now - known.at < CACHE.ttlMs) return known.answer;
      cache.delete(key);
      // Task 28: the same person's same line, still being read, is joined (nothing is awaited before it is registered, so two reads
      // made at once meet here); once it has ended, answered or not, it is joined no more.
      const joined = running.get(key);
      if (joined !== undefined) return joined;
      // Task 76d (read-f1): `earlier` is no part of the key; two reads of the same new line are the same reading.
      const reading = readOnce(transportFor, key, now, ownerRef, questionLine, funding, earlier ?? null, madeFor, asking);
      running.set(key, reading);
      const over = (): void => { if (running.get(key) === reading) running.delete(key); };
      void reading.then(over, over);
      return reading;
    }
  });
}

/**
 * Intent first (plan 2026-12-21, Task 10): the clarifying call made by the API itself inside a Start, for "Just answer it" (step 1 sends the
 * question with no answers). The same read as POST /v1/asks/clarify's for a page that shows the outcome question: the port's call with
 * version 5 when `withOutcome` (and it is sealed), else with version 4, as the route's; its charge reservation on the request's connection,
 * the person's limits and the 10-minute cache. Its caller
 * has made the route's checks first (crisis, consent, the preview's team, the country, the pool, whose `funding` it passes in `owner`).
 * Null on any refusal, timeout or failure (the port's NONE), and when the caller's `signal` ends the wait first (the read itself, and
 * its vendor call, run on to their own deadline). `madeFor`: the question it is asked for, so its cost goes with the debate this Start makes. POST /v1/asks passes a signal that never ends: a Start goes on whatever becomes of
 * the page, so it waits for the answers it is charged for, never past the call's own deadline, and never fails because of it.
 */
export async function clarifyForAsk(input: Readonly<{
  owner: Readonly<{ ownerRef: string; funding: FundingBasis | null }>; questionLine: string; madeFor: MadeFor; signal: AbortSignal; port: AskClarifyPort;
  withOutcome: boolean;
}>): Promise<AskClarifyResponse | null> {
  const { owner, questionLine, madeFor, signal, port, withOutcome } = input;
  if (signal.aborted) return null;
  let stop: (() => void) | undefined;
  const gone = new Promise<null>((resolve) => {
    stop = () => resolve(null);
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    const reply = await Promise.race([port.read(owner.ownerRef, questionLine, owner.funding, madeFor, null, withOutcome), gone]);
    return reply === null || reply.source === "NONE" ? null : reply;
  } catch {
    return null;
  } finally {
    if (stop !== undefined) signal.removeEventListener("abort", stop);
  }
}

/** How often the API sweeps the clarify reservations no charge took (0171): hourly, so none outlives about two hours (an hour's window, then a pass). */
export const ASK_CLARIFY_RESERVATION_SWEEP_EVERY_MS = 60 * 60_000;
/** One pass: batches of this many, at most this many batches, so a backlog never holds the timer; the next pass takes the rest. */
const RESERVATION_SWEEP = Object.freeze({ batch: 500, batchesPerPass: 20 });

/**
 * One pass of the sweep (0171's identity.delete_ask_clarify_reservations_due, the cross-account marker's alone): batches until one comes back short.
 * Its caller runs it outside any request, so the API's pool sends it to the system login. A batch that fails ends the pass with its failure; the
 * single-flight trigger logs one content-free line and the next pass tries again. Returns how many reservations went.
 */
export async function sweepAskClarifyReservations(deleteDue: (limit: number) => Promise<number>): Promise<number> {
  let gone = 0;
  for (let batch = 0; batch < RESERVATION_SWEEP.batchesPerPass; batch += 1) {
    const taken = await deleteDue(RESERVATION_SWEEP.batch);
    gone += taken;
    if (taken < RESERVATION_SWEEP.batch) break;
  }
  return gone;
}
