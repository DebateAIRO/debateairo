import { createHash, randomBytes, randomUUID } from "node:crypto";
import { costEnvelopeDay, languageCheckChargeMicros, type AskClarifyChargeEntry } from "@debateai/budget";
import { ClarifyQuestionSchema, DIG_BRIEF_LIMITS, DigBriefSchema, WEB_CONTRACT_LIMITS, type ClarifyQuestion, type DigBrief, type DigBriefResponse } from "@debateai/contract";
import { DIG_BRIEF_CONTRACT_ID, DIG_BRIEF_V2_SEALED_CONTRACTS, framedDigBrief, type DigBriefMaterial } from "@debateai/judgement";
import {
  ANTHROPIC_MESSAGES_BASE_URL, ANTHROPIC_MESSAGES_PATH, PREVIEW_ANTHROPIC_MESSAGES_URL, appendFramedRejection, decodeModelJson, type PromptPacket
} from "@debateai/providers";
import { exhaustive, type FundingBasis } from "@debateai/kernel";
import type { QuestionLanguageFastCheck, QuestionLanguagePolicy } from "@debateai/register";
import { ASK_CLARIFY_SPEND_REF } from "./ask-clarify.js";
import { hostedLanguageCheckPrice, type QuestionLanguagePaidRoute } from "./question-language/boot.js";
import type { FastCheckTransport } from "./question-language/fast-check.js";
import type { BeforeStartLinks, MadeFor } from "./start-step/before-start.js";
import { anthropicFastCheckTransport, type FastCheckUsage } from "./question-language/transport.js";

/**
 * THE DIG BRIEF'S CALL: one small call, before a dig starts, that writes what the dig will try to settle (packages/judgement
 * dig-brief-prompt.ts). It is the clarifying questions' call in every rule that touches the person (apps/api/src/ask-clarify.ts): the same
 * model and route (preview: the gate; hosted: the support target's key and the day pot; local: none), the same per-person charge,
 * reserved for the person before each paid call and recorded from the vendor's real counts after it (0144 and 0171; a record or a
 * reservation that cannot be written stops the calls until a restart: never spend unrecorded), the same abuse limits (the register's
 * clarify row, counted apart from the clarifying questions), and the same promise: every failure is the NONE answer, and the page then
 * offers the point's own words as the dig's question. A brief never stands between a person and their dig.
 *
 * The charge is recorded under the clarifying call's ledger code (ASK_CLARIFY_SPEND_REF): 0144's writer takes no other shape, and both are
 * the same model's small call before a debate. It counts in the person's quota at once; it is not yet given to the dig it prepares.
 *
 * Privacy: nothing here logs the debate, the point or the brief, only codes. The cache lives in this process's memory for minutes, keyed by a
 * hash under a per-process key, so it never answers one person with another's words.
 */

/** The server's bound on the whole call, the one retry included. The page waits a little past it. */
const DIG_BRIEF_DEADLINE_MS = 20_000;

/**
 * What the call is sent with: the clarifying call's model and effort, with room for a brief of the contract's lengths. The largest reply
 * the answer form allows is about 5 300 characters (the goal 400, three candidates 600, "settled when" 300, four lines found 960, two
 * questions with four answers each 1 360, the two notes 1 400, and the JSON around them); written in a language that takes 2 to 2.5
 * characters a token, that is up to about 2 650 tokens, so the cap leaves a third more than that.
 */
export const DIG_BRIEF_MODEL_SETTINGS: QuestionLanguageFastCheck = Object.freeze({
  provider: "anthropic",
  model: "claude-haiku-5-5",
  effort: "low",
  timeoutMs: DIG_BRIEF_DEADLINE_MS,
  maxOutputTokens: 3_600,
  priceMicrosUsdPerMillionTokens: Object.freeze({ input: 0, output: 0 })
});

/** The route table's input: the route reads only `fastCheck`; the instruction is the sealed contract's. */
export const DIG_BRIEF_ROUTE_POLICY: QuestionLanguagePolicy = Object.freeze({
  kind: "QUESTION_LANGUAGE_POLICY", version: 1, fastCheck: DIG_BRIEF_MODEL_SETTINGS, instruction: "Not read: the route takes the model settings only."
});

export type DigBriefTransportFor = (onUsage: (usage: FastCheckUsage) => Promise<void>) => FastCheckTransport;

/** The transports of a route, as the clarifying call's (askClarifyTransportFor), with this call's settings. */
export function digBriefTransportFor(route: QuestionLanguagePaidRoute): DigBriefTransportFor | null {
  switch (route.kind) {
    case "NONE": return null;
    case "PREVIEW": return (onUsage) => anthropicFastCheckTransport({ fetch: route.fetch, url: PREVIEW_ANTHROPIC_MESSAGES_URL, credential: undefined,
      settings: DIG_BRIEF_MODEL_SETTINGS, onUsage: async (usage) => { if (!usage.projected) await onUsage(usage); } });
    case "HOSTED": return (onUsage) => anthropicFastCheckTransport({ fetch, url: `${ANTHROPIC_MESSAGES_BASE_URL}${ANTHROPIC_MESSAGES_PATH}`,
      credential: route.credential, settings: DIG_BRIEF_MODEL_SETTINGS, onUsage, beforeSend: route.beforeSend });
    default: return exhaustive(route);
  }
}

const WINDOWS = Object.freeze({ hourMs: 3_600_000, dayMs: 86_400_000 });
const CACHE = Object.freeze({ ttlMs: 10 * 60_000, entries: 2_000 });
const PEOPLE_MAX = 20_000;
const RECORD_LATCHING_CODES: ReadonlySet<string> = new Set(["42501", "42883", "23514"]);
const RECORD_FAILURES_IN_A_ROW = 3;
/** The reservation's refusal of a request whose session is no longer the person's (0171): this request's alone, never the breaker's. */
const REQUEST_OWNER_MISMATCH = "REQUEST_OWNER_MISMATCH";

export type DigBriefFallback = "RATE_LIMITED" | "DEADLINE" | "TRANSPORT" | "UNREADABLE" | "RECORD_DOWN" | "REQUEST_OWNER_MISMATCH";

export interface DigBriefPort {
  /**
   * `funding`: what funds this person now (the room's answer); a team member's call names its grant. `madeFor`: the dig box the call is made
   * for, recorded with its charge; it changes no brief, and one reused is no call and no charge.
   */
  read(ownerRef: string, material: DigBriefMaterial, funding: FundingBasis | null, madeFor: MadeFor): Promise<DigBriefResponse>;
}

const NONE: DigBriefResponse = Object.freeze({ source: "NONE" });

/** One line of AI text within `max` characters, or null. A copied placeholder ("<a short answer>") is no answer. */
function lineOf(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const line = value.replace(/\s+/gu, " ").trim();
  if (line.length === 0 || line.length > max || (line.startsWith("<") && line.endsWith(">"))) return null;
  return line;
}

/** The usable lines of a list, repeats dropped, at most `most`. */
function linesOf(value: unknown, max: number, most: number): readonly string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const entry of value) {
    const line = lineOf(entry, max);
    if (line === null || seen.has(line.toLocaleLowerCase())) continue;
    seen.add(line.toLocaleLowerCase());
    kept.push(line);
    if (kept.length === most) break;
  }
  return kept;
}

/** A usable question to the person: its text and 2 to 4 distinct answers, or null. */
function questionOf(value: unknown): ClarifyQuestion | null {
  if (typeof value !== "object" || value === null) return null;
  const { text, answers } = value as { text?: unknown; answers?: unknown };
  const parsed = ClarifyQuestionSchema.safeParse({ text: lineOf(text, WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars),
    answers: linesOf(answers, WEB_CONTRACT_LIMITS.clarifyAnswerMaxChars, WEB_CONTRACT_LIMITS.clarifyAnswersMax) });
  return parsed.success ? parsed.data : null;
}

/**
 * The reply as code can read it: prose or fences around the JSON, a bad question or line dropped, a long list cut. Null when it has no
 * usable goal question, fewer than two candidates, no "done when" or no note for the debaters: the brief is nothing without them. A missing `needs_facts` reads as
 * false (the page then says nothing about facts). A missing or unusable note for a dig of one path per candidate is left out: the brief
 * then offers one path only.
 */
export function readDigBriefReply(text: string): DigBrief | null {
  const decoded = decodeModelJson(text);
  if (!decoded.ok || typeof decoded.value !== "object" || decoded.value === null) return null;
  const reply = decoded.value as Record<string, unknown>;
  const seen = new Set<string>();
  const questions = (Array.isArray(reply.questions) ? reply.questions : []).map(questionOf)
    .filter((question): question is ClarifyQuestion => {
      if (question === null || seen.has(question.text.toLocaleLowerCase())) return false;
      seen.add(question.text.toLocaleLowerCase());
      return true;
    }).slice(0, DIG_BRIEF_LIMITS.questionsMax);
  const brief = DigBriefSchema.safeParse({
    goal_question: lineOf(reply.goal_question, DIG_BRIEF_LIMITS.goalQuestionMaxChars),
    candidates: linesOf(reply.candidates, DIG_BRIEF_LIMITS.candidateMaxChars, DIG_BRIEF_LIMITS.candidatesMax),
    done_when: lineOf(reply.done_when, DIG_BRIEF_LIMITS.doneWhenMaxChars),
    already_found: linesOf(reply.already_found, DIG_BRIEF_LIMITS.alreadyFoundMaxChars, DIG_BRIEF_LIMITS.alreadyFoundMax),
    questions,
    needs_facts: reply.needs_facts === true,
    note_for_debaters: lineOf(reply.note_for_debaters, DIG_BRIEF_LIMITS.noteMaxChars),
    ...((note) => (note === null ? {} : { note_per_candidate: note }))(lineOf(reply.note_per_candidate, DIG_BRIEF_LIMITS.noteMaxChars))
  });
  return brief.success ? Object.freeze(brief.data) : null;
}

/** The slip order: a reply code cannot read is asked again once, with a code and a path only. */
async function readWithRecovery(material: DigBriefMaterial, transport: FastCheckTransport, signal: AbortSignal): Promise<DigBrief | null> {
  const packet: PromptPacket = framedDigBrief(material);
  const first = readDigBriefReply(await transport({ packet, signal }));
  if (first !== null) return first;
  return readDigBriefReply(await transport({ packet: appendFramedRejection(packet, { code: "DIG_BRIEF_REPLY_UNREADABLE", path: "reply" }), signal }));
}

export function createDigBrief(deps: Readonly<{
  /** The register's abuseLimits row for the clarifying call: the same bounds, counted apart. */
  limits: Readonly<{ perHour: number; perDay: number }>;
  /** Null: this deployment has no paid AI for it (local mode, no gate, no key, no writer). */
  transportFor: DigBriefTransportFor | null;
  /** The one writer (0144), on the system login. A failure stops the calls; it never fails the page. */
  record: (entry: AskClarifyChargeEntry) => Promise<void>;
  /** Before each paid call, on the request's connection: the charge id it will be recorded under, reserved for the person (0171). */
  reserve: (entry: Readonly<{ spendId: string; ownerRef: string }>) => Promise<void>;
  /** Called as a reading that names its try begins; what it returns, once a call of it has its charge written (start-step/before-start.ts). */
  making?: BeforeStartLinks["making"];
  /** Called when a box is given the brief another box's calls paid for: the dig of either takes them. */
  reused?: BeforeStartLinks["reused"];
  clock: () => Date;
  report: (line: Readonly<{ event: string; code: string }>) => void;
  deadlineMs?: number;
  newId?: () => string;
}>): DigBriefPort {
  const deadlineMs = deps.deadlineMs ?? DIG_BRIEF_DEADLINE_MS;
  // The call asks with the newest sealed version.
  if (DIG_BRIEF_V2_SEALED_CONTRACTS.at(-1)?.contractId !== DIG_BRIEF_CONTRACT_ID) throw new TypeError("DIG_BRIEF_CONTRACT_NOT_SEALED");
  const cacheKey = randomBytes(32);
  const cache = new Map<string, Readonly<{ at: number; answer: DigBriefResponse; paidBy: MadeFor }>>();
  const running = new Map<string, Readonly<{ reading: Promise<DigBriefResponse>; paidBy: MadeFor }>>();
  const calls = new Map<string, number[]>();
  const newId = deps.newId ?? randomUUID;
  let recordDown = false;
  let recordFailures = 0;
  const recordFailed = (failure: unknown): void => {
    const code = typeof failure === "object" && failure !== null && "code" in failure ? String(failure.code) : "";
    recordFailures += 1;
    if (RECORD_LATCHING_CODES.has(code) || recordFailures >= RECORD_FAILURES_IN_A_ROW) recordDown = true;
  };
  const charge = async (spendId: string, ownerRef: string, funding: FundingBasis | null, { tryRef }: MadeFor, usage: FastCheckUsage): Promise<void> => {
    try {
      const price = hostedLanguageCheckPrice(DIG_BRIEF_MODEL_SETTINGS.priceMicrosUsdPerMillionTokens, DIG_BRIEF_MODEL_SETTINGS.model, usage.inputTokens);
      await deps.record(Object.freeze({ spendId, ownerRef, providerRef: ASK_CLARIFY_SPEND_REF, chargedOn: costEnvelopeDay(deps.clock()),
        chargeMicros: languageCheckChargeMicros(usage, price), inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
        grant: funding?.kind === "INTERNAL" ? Object.freeze({ grantId: funding.grantId, grantEventId: funding.grantEventId }) : null,
        tryRef }));
      recordFailures = 0;
    } catch (failure) {
      recordFailed(failure);
      deps.report({ event: "api.dig_brief.charge_unrecorded", code: "RECORD_DOWN" });
    }
  };
  const fallback = (code: DigBriefFallback): DigBriefResponse => {
    deps.report({ event: "api.dig_brief.none", code });
    return NONE;
  };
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
  const readOnce = async (transportFor: DigBriefTransportFor, key: string, now: number, ownerRef: string, material: DigBriefMaterial,
    funding: FundingBasis | null, { tryRef }: MadeFor): Promise<DigBriefResponse> => {
    if (recordDown) return fallback("RECORD_DOWN");
    if (!admitted(ownerRef, now)) return fallback("RATE_LIMITED");
    // Every call of this reading is of the Start that comes while it runs, the second try of an unreadable reply too, also when that begins after it.
    const written = tryRef === null ? undefined : deps.making?.(tryRef);
    const unsent: { code: "REQUEST_OWNER_MISMATCH" | "RECORD_DOWN" | null } = { code: null };
    // Each paid call (the slip order may make two) under its own charge id, reserved before it is sent and charged by it after.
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
        await charge(spendId, ownerRef, funding, { tryRef }, usage);
        await written?.();
      })(input);
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadlineMs);
    const abandoned = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("DIG_BRIEF_DEADLINE")), { once: true });
    });
    try {
      const brief = await Promise.race([readWithRecovery(material, transport, controller.signal), abandoned]);
      if (brief === null) return fallback("UNREADABLE");
      const answer: DigBriefResponse = Object.freeze({ source: "AI", brief });
      cache.set(key, Object.freeze({ at: now, answer, paidBy: { tryRef } }));
      if (cache.size > CACHE.entries) cache.delete(cache.keys().next().value!);
      return answer;
    } catch {
      return fallback(unsent.code ?? (controller.signal.aborted ? "DEADLINE" : "TRANSPORT"));
    } finally {
      clearTimeout(timer);
    }
  };
  return Object.freeze({
    async read(ownerRef: string, material: DigBriefMaterial, funding: FundingBasis | null, madeFor: MadeFor): Promise<DigBriefResponse> {
      const transportFor = deps.transportFor;
      if (transportFor === null) return NONE;
      const now = deps.clock().getTime();
      // The same person's same point with the same neighbours, within the cache's time, is the same brief.
      const key = createHash("sha256").update(cacheKey).update(ownerRef).update("\0").update(JSON.stringify(material)).digest("base64url");
      const known = cache.get(key);
      /** The brief of another box (this one's before a reload, say) costs nothing more, and goes with this box's dig as if made for it. */
      const reused = (paidBy: MadeFor): void => {
        if (madeFor.tryRef !== null && paidBy.tryRef !== null) deps.reused?.(madeFor.tryRef, paidBy.tryRef);
      };
      if (known !== undefined && now - known.at < CACHE.ttlMs) {
        reused(known.paidBy);
        return known.answer;
      }
      cache.delete(key);
      const joined = running.get(key);
      if (joined !== undefined) {
        reused(joined.paidBy);
        return joined.reading;
      }
      const reading = readOnce(transportFor, key, now, ownerRef, material, funding, madeFor);
      running.set(key, Object.freeze({ reading, paidBy: madeFor }));
      const over = (): void => { if (running.get(key)?.reading === reading) running.delete(key); };
      void reading.then(over, over);
      return reading;
    }
  });
}
