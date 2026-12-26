import { createHash, randomBytes, randomUUID } from "node:crypto";
import { costEnvelopeDay, languageCheckChargeMicros, type AskClarifyChargeEntry, type LanguageCheckSpendEntry } from "@debateai/budget";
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
import { askClarifyPolicyStartValues, type QuestionLanguageFastCheck, type QuestionLanguagePolicy } from "@debateai/register";
import { hostedLanguageCheckPrice, type QuestionLanguagePaidRoute } from "./question-language/boot.js";
import type { FastCheckTransport } from "./question-language/fast-check.js";
import type { BeforeStartLinks, MadeFor } from "./start-step/before-start.js";
import { anthropicFastCheckTransport, type FastCheckUsage } from "./question-language/transport.js";

/**
 * DYNAMIC STEP 2 (plan 2026-10-31-r22-owner-changes decisions 29 and 31): one small Haiku call, before any debate exists, that writes the clarifying
 * questions for the ask page. The page never waits on it past a bound and never fails because of it: every failure here is the NONE answer, and the
 * page then shows no questions, only the person's own-words boxes.
 *
 * Money (stage 1 repairs, 2026-12-24): only the person who got the answer pays. Every try is asked under its own charge id and its cost is held until the
 * step has ended. Then the ONE try whose reply is given counts in the person's quota, at its real size, when somebody received it: a caller still
 * connected, or the question the account keeps. Every other try (unreadable, not chosen, broken, cut off, of a size nobody named) and every reply
 * nobody received is the site's own cost, so nothing is ever counted that would have to be given back. A cost that is told after the step has ended (a
 * hosted send the limit cut short) is the site's too, on the preview also: there only a call its gate was paid for is told, and one of a size nobody named is
 * the site's at the most it can come to.
 *
 * The person's record (0144): one row naming the person, the cost and the time, beside a run-less ledger row that keeps it in the site's day. The windows,
 * a team member's grant and the team's one limit all read it. The caller asks first whether the pool is empty: empty, no call. The site's record is the
 * language check's (0118, `recordSite`): one run-less row that names nobody.
 * Each paid call's charge id is reserved for the person first (0171), on the request's own connection while its session is live, so the record after the
 * call, which 0171 made the system login's alone (main.ts's site X32), names the person whatever became of the session meanwhile (a sign-out, a
 * step-up's new token); a reservation the database refuses (the session is not the person's any more) means no further call for this request. A record or a reservation that cannot be written stops the calls until a restart
 * (never spend unrecorded). The database keeps the grant a team member's call names only when it is that person's own and was running when the call was
 * reserved, and otherwise records the call on the person's own plan, refusing nothing. A reservation names its person for an hour: every call is recorded
 * well within that, as the limit below ends the call, the pool waits 5 s at most for a connection and production ends a statement at 30 s. The
 * reservations no charge took (a refused, skipped or abandoned call, or one the site paid for) go with the next reservations, or with the hourly sweep
 * below, which the API runs outside any request.
 *
 * Privacy: nothing here logs the question, the reply or the suggestions, only codes. Nothing is written to a database or a file but the money rows. The
 * cache below lives in this process's memory for minutes and is keyed by a hash under a per-process key, so it can never answer one person with
 * another's words.
 *
 * The limits are the register's abuseLimits row (R22 decision 18): a guard against a stuck page, not a quota. Per person, per process. A request takes
 * its one call from them as soon as it would make one, and keeps it whatever stops the call after (a refused reservation, a day-pot skip, a vendor's
 * refusal): giving it back would leave the limits no bound on a page that loops.
 */

/** The bound on the whole step, retries included, where the register holds no askClarifyPolicy row: the owner's start value (2026-12-23). */
const ASK_CLARIFY_LIMIT_MS = askClarifyPolicyStartValues().call_limit_ms;

/**
 * After how long the person may go on without the clarifying call, where the register holds no askClarifyPolicy row: the owner's 15 seconds. A
 * Start ("Just answer it" on step 1) waits that long and then starts the debate as sent. A call the Start began ends there (one the preview's
 * guard still holds back may yet be sent, for nobody: its cost stands in the guard's own book); one a page began goes on.
 */
export const ASK_CLARIFY_START_WAIT_MS = askClarifyPolicyStartValues().go_on_ms;

/** The site's code for a try nobody pays for: the language check's own name, which 0118's writer accepts. Names no person. */
export const ASK_CLARIFY_SITE_SPEND_REF = "language-check:anthropic:claude-haiku-5-5" as const;

/** What the call is sent with. A price of zero: `hostedLanguageCheckPrice` takes the reviewed provider table's, and refuses a model off it. */
export const ASK_CLARIFY_MODEL_SETTINGS: QuestionLanguageFastCheck = Object.freeze({
  provider: "anthropic",
  model: "claude-haiku-5-5",
  effort: "low",
  timeoutMs: ASK_CLARIFY_LIMIT_MS,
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
 * there. Preview: the guarded fetch through the Anthropic gate, no key, which tells only of a call the gate was paid for: only the vendor's real
 * counts reach the person's quota, and a call charged at its most is the site's. Hosted: the support target's key and the day-pot gate, as the language check.
 * A call the guarded fetch refused or held back fails with that refusal's own error, so its code can be told (the transport names every failed send alike).
 */
export function askClarifyTransportFor(route: QuestionLanguagePaidRoute): AskClarifyTransportFor | null {
  switch (route.kind) {
    case "NONE": return null;
    case "PREVIEW": return (onUsage, settings = ASK_CLARIFY_MODEL_SETTINGS) => async (input) => {
      let refused: unknown;
      const send = anthropicFastCheckTransport({ fetch: async (...given) => route.fetch(...given).catch((failure: unknown) => { refused = failure; throw failure; }),
        url: PREVIEW_ANTHROPIC_MESSAGES_URL, credential: undefined, settings, onUsage });
      return send(input).catch((failure: unknown) => { throw !input.signal.aborted && typedCodeOf(refused) !== null ? refused : failure; });
    };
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

/** Who waits for this read. Absent (a caller that hands the reply on itself): it is received. */
export type AskClarifyListener = Readonly<{
  /** How long this caller lets the call run; absent, the setting's limit. A later listener with a longer one lengthens it. */
  limitMs?: number;
  /** Asked once, when the reply is there: is this caller still connected? */
  listening?: () => boolean;
  /** Asked when nobody is: did the kept question take the reply? A failure is a no. */
  keep?: (answer: AskClarifyResponse) => Promise<boolean>;
}>;

/** What became of a reply that was given: a caller had it, the kept question took it, or neither. */
type AskClarifyHeard = "RECEIVED" | "KEPT" | "NOBODY";

/**
 * One content-free line. `cause`: an error's own typed code (typedCodeOf), or who had the reply; `ms`: the step's time; `tries`: the calls it made;
 * `second`: the first try's reply was given because the second gave nothing: why (UNREADABLE, DEADLINE, or as `cause`). */
export type AskClarifyReportLine = Readonly<{ event: string; code: string; cause?: string; second?: string; ms?: number; tries?: number }>;

/** An error's own typed code, or null. Never its message: that may hold anything, a word of the question too. */
export function typedCodeOf(failure: unknown): string | null {
  const code = typeof failure === "object" && failure !== null && "code" in failure ? failure.code : null;
  return typeof code === "string" && /^[A-Z0-9_]{1,80}$/u.test(code) ? code : null;
}

export interface AskClarifyPort {
  /** The setting: after how long the person may go on without the reply (the register's askClarifyPolicy row; absent, its start value). */
  readonly goOnMs?: number;
  /**
   * `funding`: what funds this person now (the room's answer); a team member's call names its grant. V4 start step, Task 76d (read-f1):
   * `earlier`, the questions shown for an earlier wording and the person's answers, framed only once version 2 is sealed. It never
   * changes which reply is reused: the same person's same line within the cache's time is the same reading. `madeFor`: the question the
   * call is made for, recorded with its charge; it changes no reply either, and a reply reused is no call and no charge.
   * Intent first (plan 2026-12-21, Task 3): `withOutcome`, the page asks for the outcome question; the call is then asked with version 5
   * when that is sealed, and the reply may carry `outcome` and `harm`. Without it, today's call and reply. A reading asked one way is never
   * reused for the other.
   * `listener`: who waits, for how long, and whether the reply reached them; it decides who pays (see Money above).
   */
  read(ownerRef: string, questionLine: string, funding: FundingBasis | null, madeFor: MadeFor, earlier?: AskClarifyEarlier | null,
    withOutcome?: boolean, listener?: AskClarifyListener): Promise<AskClarifyResponse>;
  /**
   * The same person's same line, asked the same way (`withOutcome`), while it is still being read or its reply is kept: that reply. NONE
   * otherwise; no AI is ever asked. `listener`: as `read`'s.
   */
  joined?(ownerRef: string, questionLine: string, withOutcome?: boolean, listener?: AskClarifyListener): Promise<AskClarifyResponse>;
}

const NONE: AskClarifyResponse = Object.freeze({ source: "NONE" });
/** A refusal every later record would meet too latches at once; any other failure after this many in a row. */
const RECORD_LATCHING_CODES: ReadonlySet<string> = new Set(["42501", "42883", "23514"]);
const RECORD_FAILURES_IN_A_ROW = 3;
/**
 * The security review's 0171 (F5): the reservation refuses, with 42501, an owner that is not the account of the live session the request's connection
 * presents. Only this request meets that (its session ended, or a step-up replaced its token, before the call was sent), never the next person's, so it
 * neither latches the breaker nor counts towards it. Refused before the first call, the request makes no paid call and shows no questions; refused before
 * the re-ask, there is no second call, and the first call's reading, reserved while the session was live, stands as for any other failed re-ask. Either way the request has taken its one call from the person's limits, as every request that reaches a call does (a day-pot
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

/** A reading, and which of the step's calls gave it (0 for the first). `second`: the first's, as the second call gave nothing: its code. */
type Chosen = Readonly<{ reading: Reading; at: number; second?: string }>;
/** Whether a reading has a question to show. */
const hasSomething = (reading: Reading | null): reading is Reading => reading !== null
  && (reading.purpose !== null || reading.questions.length > 0 || reading.cares !== null || reading.outcome !== null);

/**
 * The rest of the slip order (owner 2026-10-12): code reads the reply; a reply with no purpose question, or nothing readable, is asked again once
 * with a code and a path only. The owner's middle step, a smaller follow-up, saves nothing here: the whole reply is smaller than the turn it would
 * resend. If the second try fails or gives nothing to show, or the limit passes while it runs, the first try's questions are the answer (`hold`
 * hears of them before the second is sent); so they are when it has fewer questions and still no purpose question.
 * Task 76d: `later`, the sealed version 2 or version 3 contract the call is asked with (null while only version 1 is sealed); with it,
 * `earlier` is framed and the reply read as that version's. Without it, version 1's packet, byte for byte, whatever `earlier` says.
 * 16b: a sentence code cannot use is no slip: it is never asked for again (the reading it came with stands, without it). Intent first
 * (Task 3): nor is a missing or unusable outcome question.
 * The reading says which try it came from, the first or the second: that one is the person's to pay. Null: nothing to show.
 */
async function readWithRecovery(questionLine: string, earlier: AskClarifyEarlier | null, later: PromptContract | null, version: AskClarifyVersion,
  transport: FastCheckTransport, signal: AbortSignal, hold: (first: Chosen) => void): Promise<Chosen | null> {
  const packet: PromptPacket = framedAskClarify(questionLine, later === null ? {} : { contract: later, ...(earlier === null ? {} : { earlier }) });
  const first = readAskClarifyReply(await transport({ packet, signal }), version);
  const held = hasSomething(first) ? Object.freeze({ reading: first, at: 0 }) : null;
  if (held !== null) {
    if (held.reading.purpose !== null) return held;
    hold(held);
  }
  const again = appendFramedRejection(packet, first === null
    ? { code: "ASK_CLARIFY_REPLY_UNREADABLE", path: "reply" }
    : { code: "ASK_CLARIFY_PURPOSE_MISSING", path: "purpose" });
  let second: Reading | null;
  try {
    second = readAskClarifyReply(await transport({ packet: again, signal }), version);
  } catch (failure) {
    if (held === null) throw failure;
    return Object.freeze({ ...held, second: typedCodeOf(failure) ?? "UNKNOWN" });
  }
  return hasSomething(second) && (second.purpose !== null || second.questions.length >= (first?.questions.length ?? 0))
    ? Object.freeze({ reading: second, at: 1 }) : held === null || second !== null ? held : Object.freeze({ ...held, second: "UNREADABLE" });
}

/** The version a read is asked with: its sealed contract (null: version 1's packet), how its reply is read, and what the call is sent with. */
type Asking = Readonly<{ later: PromptContract | null; version: AskClarifyVersion; settings: QuestionLanguageFastCheck }>;
/** A read still waiting on its AI, and how one more caller waits with it. */
type RunningRead = Readonly<{ answer: Promise<AskClarifyResponse>; join(listener: AskClarifyListener | undefined): void }>;

export function createAskClarify(deps: Readonly<{
  /** The register's abuseLimits row: enough for a person who edits their question, little for a page reloaded in a loop. */
  limits: Readonly<{ perHour: number; perDay: number }>;
  /** Null: this deployment has no paid AI for it (local mode, no gate, no key, no writer). */
  transportFor: AskClarifyTransportFor | null;
  /** The one writer (0144), on the system login since 0171 (main.ts's site X32). A failure stops the calls; it never fails the page. */
  record: (entry: AskClarifyChargeEntry) => Promise<void>;
  /** The language check's writer (0118; main.ts's site X30), for every call the person does not pay for. Its failure counts as `record`'s does, but for a cost that is only counted (`countOnly`). */
  recordSite: (entry: LanguageCheckSpendEntry) => Promise<void>;
  /** Before each paid call, on the request's connection: the charge id it will be recorded under, reserved for the person (0171). */
  reserve: (entry: Readonly<{ spendId: string; ownerRef: string }>) => Promise<void>;
  /** Called as a reading that names its try begins; what it returns, once a call of it has its charge written (start-step/before-start.ts). */
  making?: BeforeStartLinks["making"];
  clock: () => Date;
  report: (line: AskClarifyReportLine) => void;
  /** The setting: how long the whole step may take (the register's askClarifyPolicy row; absent, its start value). */
  deadlineMs?: number;
  /** The setting: after how long the person may go on without it (the same row). The step only passes it on: to a Start, and to the page. */
  goOnMs?: number;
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
  const deadlineMs = deps.deadlineMs ?? ASK_CLARIFY_LIMIT_MS;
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
   * by the same person while the first runs gets the first's answer: one AI call, counted once, and no call taken from the limits. Each says
   * who waits (`join`), so the call runs as long as the longest of them lets it.
   */
  const running = new Map<string, RunningRead>();
  const calls = new Map<string, number[]>();
  const newId = deps.newId ?? randomUUID;
  let recordDown = false;
  /** In a row, each writer its own: one that still works never hides that the other does not. */
  const recordFailures = { person: 0, site: 0 };
  /** A record or a reservation that failed: the breaker counts it, and latches at once for a refusal every later one would meet too. */
  const recordFailed = (failure: unknown, whose: "person" | "site"): void => {
    const code = typeof failure === "object" && failure !== null && "code" in failure ? String(failure.code) : "";
    recordFailures[whose] += 1;
    if (RECORD_LATCHING_CODES.has(code) || recordFailures[whose] >= RECORD_FAILURES_IN_A_ROW) recordDown = true;
  };
  /**
   * One call's cost, once: on the person's quota under the id reserved for it, or the site's own (`payer`: the person and what funds them, or null).
   * Never throws: a failed record is one code line, and the breaker. `settings`: what the call was sent with, after the version it was asked with
   * (Task 10: its price and model are read there).
   */
  const charge = async (one: Readonly<{ spendId: string; tryRef: string | null; usage: FastCheckUsage; on: string }>, payer: Readonly<{ ownerRef: string; funding: FundingBasis | null }> | null,
    settings: QuestionLanguageFastCheck): Promise<void> => {
    const { spendId, tryRef, usage, on } = one;
    try {
      const price = hostedLanguageCheckPrice(settings.priceMicrosUsdPerMillionTokens, settings.model, usage.inputTokens);
      const cost = { spendId, chargedOn: on, chargeMicros: languageCheckChargeMicros(usage, price), inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
      if (payer === null) await deps.recordSite(Object.freeze({ ...cost, providerRef: ASK_CLARIFY_SITE_SPEND_REF }));
      else {
        await deps.record(Object.freeze({ ...cost, ownerRef: payer.ownerRef, providerRef: ASK_CLARIFY_SPEND_REF, grant: payer.funding?.kind === "INTERNAL"
          ? Object.freeze({ grantId: payer.funding.grantId, grantEventId: payer.funding.grantEventId }) : null,
          tryRef }));
      }
      if (usage.countOnly !== true) recordFailures[payer === null ? "site" : "person"] = 0;
    } catch (failure) {
      // A cost told only to be counted touches the breaker neither way: a count never stops anybody's call.
      if (usage.countOnly !== true) recordFailed(failure, payer === null ? "site" : "person");
      deps.report({ event: "api.ask_clarify.charge_unrecorded", code: "RECORD_DOWN" });
    }
  };
  const fallback = (code: AskClarifyFallback, told: Omit<AskClarifyReportLine, "event" | "code"> = { ms: 0, tries: 0 }): AskClarifyResponse => {
    deps.report({ event: "api.ask_clarify.none", code, ...told });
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
  /** What became of a reply: every listener is asked whether it is still there, and only when none is, whether the kept question took it. */
  const heardBy = async (listeners: readonly (AskClarifyListener | undefined)[], answer: AskClarifyResponse): Promise<AskClarifyHeard> => {
    if (listeners.map((one) => one?.listening?.() ?? true).includes(true)) return "RECEIVED";
    for (const one of listeners) if (one?.keep !== undefined && await one.keep(answer).catch(() => false)) return "KEPT";
    return "NOBODY";
  };
  /**
   * One read's AI call and answer (the cache keeps an AI answer for CACHE.ttlMs). A read joined while this one runs (Task 28) is the same person's, and
   * shares this read's one call and its reservation, made on the connection of the request that started it; if that request's session was refused, the
   * read answers no questions, and the joined request with it, which costs a page its questions for that wording and nothing else.
   */
  const startRead = (transportFor: AskClarifyTransportFor, key: string, now: number, ownerRef: string, questionLine: string,
    funding: FundingBasis | null, earlier: AskClarifyEarlier | null, { tryRef }: MadeFor, asking: Asking, listener: AskClarifyListener | undefined): RunningRead => {
    const { later, version, settings } = asking;
    const refused = (code: AskClarifyFallback): RunningRead => Object.freeze({ answer: Promise.resolve(fallback(code)), join: () => undefined });
    if (recordDown) return refused("RECORD_DOWN");
    if (!admitted(ownerRef, now)) return refused("RATE_LIMITED");
    // What the person pays of this reading is of the Start that comes while it runs, the second try of an unreadable reply too, also when that begins after it.
    const written = tryRef === null ? undefined : deps.making?.(tryRef);
    /** What stopped a call before it was sent, if anything: this request's own refusal, or the record's failure. */
    const unsent: { code: "REQUEST_OWNER_MISMATCH" | "RECORD_DOWN" | null } = { code: null };
    /** The step's calls in their order, each with its cost once it is told; `ended`: who pays is decided, and what is told later is the site's. */
    const tries: { readonly spendId: string; readonly tryRef: string | null; usage: FastCheckUsage | null; on: string }[] = [];
    let ended = false;
    // Each paid call (the slip order may make two, one after the other) under its own charge id, reserved before it is sent.
    const transport: FastCheckTransport = async (input) => {
      const spendId = newId();
      try {
        await deps.reserve(Object.freeze({ spendId, ownerRef }));
      } catch (failure) {
        if (failure instanceof Error && failure.message === REQUEST_OWNER_MISMATCH) unsent.code = REQUEST_OWNER_MISMATCH;
        else {
          unsent.code = "RECORD_DOWN";
          recordFailed(failure, "person");
        }
        throw failure;
      }
      const one: (typeof tries)[number] = { spendId, tryRef, usage: null, on: "" };
      tries.push(one);
      return transportFor(async (usage) => {
        one.usage = usage;
        one.on = costEnvelopeDay(deps.clock());
        if (ended) await charge({ ...one, usage }, null, settings);
      }, settings)(input);
    };
    /** Who pays, once: the person for the try whose reply somebody had, at the size the vendor named; the site for all the others. */
    const settle = async (theirs: number | null): Promise<void> => {
      // The costs told so far, taken in the same moment: one told from here on is recorded where it is told, and none twice.
      ended = true;
      const told = tries.map((one) => ({ ...one }));
      for (const [at, { usage, ...one }] of told.entries()) {
        if (usage !== null) await charge({ ...one, usage }, at === theirs && !usage.projected ? { ownerRef, funding } : null, settings);
      }
      if (theirs !== null) await written?.();
    };
    const controller = new AbortController();
    const startedAt = performance.now();
    const took = (): number => Math.round(performance.now() - startedAt);
    const listeners: (AskClarifyListener | undefined)[] = [];
    let limitMs = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const join = (one: AskClarifyListener | undefined): void => {
      listeners.push(one);
      const theirs = Math.min(one?.limitMs ?? deadlineMs, deadlineMs);
      if (ended || controller.signal.aborted || theirs <= limitMs) return;
      limitMs = theirs;
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), Math.max(0, limitMs - (performance.now() - startedAt)));
    };
    join(listener);
    const abandoned = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("ASK_CLARIFY_DEADLINE")), { once: true });
    });
    const answered = async (): Promise<AskClarifyResponse> => {
      const first: { held: Chosen | null } = { held: null };
      let chosen: Chosen | null;
      try {
        chosen = await Promise.race([readWithRecovery(questionLine, earlier, later, version, transport, controller.signal, (held) => { first.held = held; }), abandoned]);
      } catch (failure) {
        const ms = took();
        // The limit passed while the second try ran: the first reply that is held is the answer.
        chosen = first.held === null ? null : { ...first.held, second: "DEADLINE" };
        if (chosen === null) {
          await settle(null);
          return controller.signal.aborted && unsent.code === null ? fallback("DEADLINE", { ms, tries: tries.length })
            : fallback(unsent.code ?? "TRANSPORT", { cause: typedCodeOf(failure) ?? "UNKNOWN", ms, tries: tries.length });
        }
      } finally {
        clearTimeout(timer);
      }
      const ms = took();
      if (chosen === null) {
        await settle(null);
        return fallback("UNREADABLE", { ms, tries: tries.length });
      }
      const { reading } = chosen;
      // Version 5: the outcome question and the harm mark only add to the reply; under the others both are absent, and the reply is today's.
      const questions = { source: "AI", questions: reading.questions, ...(reading.purpose === null ? {} : { purpose: reading.purpose }),
        ...(reading.cares === null ? {} : { cares: reading.cares }), ...(reading.outcome === null ? {} : { outcome: reading.outcome }),
        ...(reading.harm ? { harm: true } : {}) };
      // 16b: the sentence only adds to the reply. One the AI got wrong, or one the contract refuses, is left out and the questions answered.
      const restated = reading.restatement === null ? null : AskClarifyResponseSchema.safeParse({ ...questions, restatement: reading.restatement });
      const read = restated?.success === true ? restated : AskClarifyResponseSchema.safeParse(questions);
      if (!read.success) {
        await settle(null);
        return fallback("TRANSPORT", { cause: "UNKNOWN", ms, tries: tries.length });
      }
      if (restates(version) && restated?.success !== true) deps.report({ event: "api.ask_clarify.restatement_none", code: "RESTATEMENT_UNUSABLE" });
      const answer = read.data;
      const heard = await heardBy(listeners, answer);
      await settle(heard === "NOBODY" ? null : chosen.at);
      const second = chosen.second === undefined ? {} : { second: controller.signal.aborted ? "DEADLINE" : unsent.code ?? chosen.second };
      deps.report({ event: "api.ask_clarify.answered", code: "AI", cause: heard, ...second, ms, tries: tries.length });
      cache.set(key, Object.freeze({ at: now, answer }));
      if (cache.size > CACHE.entries) cache.delete(cache.keys().next().value!);
      return answer;
    };
    return Object.freeze({ answer: answered(), join });
  };
  // Intent first (Task 3): the version asked is part of the key, so a reading asked one way never answers a read asked the other.
  const keyOf = (ownerRef: string, questionLine: string, asking: Asking): string =>
    createHash("sha256").update(cacheKey).update(ownerRef).update("\0").update(questionLine).update("\0")
      .update(asking.later?.contractId ?? "v1").digest("base64url");
  return Object.freeze({
    goOnMs: deps.goOnMs ?? ASK_CLARIFY_START_WAIT_MS,

    async joined(ownerRef: string, questionLine: string, outcomeAsked?: boolean, listener?: AskClarifyListener): Promise<AskClarifyResponse> {
      const key = keyOf(ownerRef, questionLine, outcomeAsked === true ? withOutcome : today);
      const known = cache.get(key);
      if (known !== undefined && deps.clock().getTime() - known.at < CACHE.ttlMs) return known.answer;
      const read = running.get(key);
      read?.join(listener);
      return read?.answer ?? NONE;
    },

    async read(ownerRef: string, questionLine: string, funding: FundingBasis | null, madeFor: MadeFor, earlier?: AskClarifyEarlier | null,
      outcomeAsked?: boolean, listener?: AskClarifyListener): Promise<AskClarifyResponse> {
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
      if (joined !== undefined) {
        joined.join(listener);
        return joined.answer;
      }
      // Task 76d (read-f1): `earlier` is no part of the key; two reads of the same new line are the same reading.
      const reading = startRead(transportFor, key, now, ownerRef, questionLine, funding, earlier ?? null, madeFor, asking, listener);
      running.set(key, reading);
      const over = (): void => { if (running.get(key) === reading) running.delete(key); };
      void reading.answer.then(over, over);
      return reading.answer;
    }
  });
}

/**
 * Intent first (plan 2026-12-21, Task 10): the clarifying call made by the API itself inside a Start, for "Just answer it" (step 1 sends the
 * question with no answers). The same read as POST /v1/asks/clarify's for a page that shows the outcome question: the port's call with
 * version 5 when `withOutcome` (and it is sealed), else with version 4, as the route's; its charge reservation on the request's connection,
 * the person's limits and the 10-minute cache. Its caller
 * has made the route's checks first (crisis, consent, the preview's team, the country, the pool, whose `funding` it passes in `owner`).
 * Null on any refusal, timeout or failure (the port's NONE), and when the caller's `signal` or the setting's wait (the port's `goOnMs`) ends first.
 * `madeFor`: the question it is asked for, so its cost goes with the debate this Start makes. POST /v1/asks passes a signal that never ends: a
 * Start goes on whatever becomes of the page. The Start pays for the answers it takes and for no others: the moment it is asked whether it
 * still waits, it has either stopped (the debate starts as sent, and the call it began ends there, the site's), or it stays for that reply
 * while it is recorded. A page's call it had joined goes on for the page.
 */
export async function clarifyForAsk(input: Readonly<{
  owner: Readonly<{ ownerRef: string; funding: FundingBasis | null }>; questionLine: string; madeFor: MadeFor; signal: AbortSignal; port: AskClarifyPort;
  withOutcome: boolean;
}>): Promise<AskClarifyResponse | null> {
  const { owner, questionLine, madeFor, signal, port, withOutcome } = input;
  const waitMs = port.goOnMs ?? ASK_CLARIFY_START_WAIT_MS;
  if (signal.aborted) return null;
  let waiting: "YES" | "NO" | "TAKES_IT" = "YES";
  let stop: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = port.read(owner.ownerRef, questionLine, owner.funding, madeFor, null, withOutcome, {
      limitMs: waitMs,
      listening: () => {
        if (waiting === "YES") waiting = "TAKES_IT";
        return waiting === "TAKES_IT";
      }
    });
    // After the port's own timer, set in `read`: at that moment a call this Start began ends first, and a first reply it holds is still given.
    const gone = new Promise<null>((resolve) => {
      stop = () => { waiting = "NO"; resolve(null); };
      signal.addEventListener("abort", stop, { once: true });
      timer = setTimeout(() => { if (waiting === "YES") stop!(); }, waitMs);
    });
    const reply = await Promise.race([read, gone]);
    return reply === null || reply.source === "NONE" ? null : reply;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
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
