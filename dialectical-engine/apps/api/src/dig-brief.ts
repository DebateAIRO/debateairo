import { createHash, randomBytes, randomUUID } from "node:crypto";
import { costEnvelopeDay, languageCheckChargeMicros, type AskClarifyChargeEntry, type LanguageCheckSpendEntry } from "@debateai/budget";
import { ClarifyQuestionSchema, DIG_BRIEF_LIMITS, DigBriefSchema, WEB_CONTRACT_LIMITS, type ClarifyQuestion, type DigBrief, type DigBriefResponse } from "@debateai/contract";
import { DIG_BRIEF_CONTRACT_ID, DIG_BRIEF_V2_SEALED_CONTRACTS, framedDigBrief, type DigBriefMaterial } from "@debateai/judgement";
import { appendFramedRejection, decodeModelJson, type PromptPacket } from "@debateai/providers";
import type { FundingBasis } from "@debateai/kernel";
import { askClarifyPolicyStartValues, type QuestionLanguageFastCheck, type QuestionLanguagePolicy } from "@debateai/register";
import {
  ASK_CLARIFY_SITE_SPEND_REF, ASK_CLARIFY_SPEND_REF, askClarifyTransportFor, typedCodeOf, type AskClarifyListener, type AskClarifyReportLine
} from "./ask-clarify.js";
import { hostedLanguageCheckPrice, type QuestionLanguagePaidRoute } from "./question-language/boot.js";
import type { FastCheckTransport } from "./question-language/fast-check.js";
import type { BeforeStartLinks, MadeFor } from "./start-step/before-start.js";
import type { FastCheckUsage } from "./question-language/transport.js";

/**
 * THE DIG BRIEF'S CALL: one small call, before a dig starts, that writes what the dig will try to settle (packages/judgement
 * dig-brief-prompt.ts). It is the clarifying questions' call in every rule that touches the person (apps/api/src/ask-clarify.ts): the same
 * model and route (preview: the gate; hosted: the support target's key and the day pot; local: none), the same money, the same abuse
 * limits (the register's clarify row, counted apart from the clarifying questions), and the same promise: every failure is the NONE answer,
 * and the page then offers the point's own words as the dig's question. A brief never stands between a person and their dig.
 *
 * Money (stage 1 repairs, Task 4c; ask-clarify.ts, Money): each try has its own charge id, reserved for the person before it is sent (0171), and
 * its cost is held until the step has ended. Then the one try whose brief is given counts in the person's quota, at its real size, when the
 * dig's window was still open to receive it. Nothing keeps a brief but the memory below, so a brief that came after the window was closed, and
 * every other try (unreadable, broken, cut off, of a size nobody named), is the site's own cost (0118). The same person's next opening of the
 * window within the memory's time gets the brief from there, free: one the site paid for stays the site's. A record or a reservation that
 * cannot be written stops the calls until a restart (never spend unrecorded).
 *
 * A slow brief is not lost: the page stops waiting after DIG_BRIEF_PAGE.stopsWaitingMs and offers the point's own words, the call runs on to the
 * clarifying call's limit (the register's askClarifyPolicy row; never less than 20 s), and the brief then waits in the memory for that person. A restart of the API
 * loses the memory and the calls still running: the next opening is a new call, which the person pays for when they get its brief.
 *
 * The person's charge is recorded under the clarifying call's ledger code (ASK_CLARIFY_SPEND_REF): 0144's writer takes no other shape, and both are
 * the same model's small call before a debate. It counts in the person's quota at once; it is not yet given to the dig it prepares.
 *
 * Privacy: nothing here logs the debate, the point or the brief, only codes. The cache lives in this process's memory for minutes, keyed by a
 * hash under a per-process key, so it never answers one person with another's words.
 */

/** The bound on the whole call, the one retry included, where the register holds no askClarifyPolicy row: the clarifying call's own. */
const DIG_BRIEF_LIMIT_MS = askClarifyPolicyStartValues().call_limit_ms;
/**
 * When the website's page stops waiting for a brief (its DIG_BRIEF_PAGE_WAIT_MS; a test holds the two together). A page that has asked for longer
 * did not get the brief, whether or not the server was told that it left, so it never pays for one.
 */
export const DIG_BRIEF_PAGE = Object.freeze({ stopsWaitingMs: 22_000 });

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
  timeoutMs: DIG_BRIEF_LIMIT_MS,
  maxOutputTokens: 3_600,
  priceMicrosUsdPerMillionTokens: Object.freeze({ input: 0, output: 0 })
});

/** The route table's input: the route reads only `fastCheck`; the instruction is the sealed contract's. */
export const DIG_BRIEF_ROUTE_POLICY: QuestionLanguagePolicy = Object.freeze({
  kind: "QUESTION_LANGUAGE_POLICY", version: 1, fastCheck: DIG_BRIEF_MODEL_SETTINGS, instruction: "Not read: the route takes the model settings only."
});

export type DigBriefTransportFor = (onUsage: (usage: FastCheckUsage) => Promise<void>) => FastCheckTransport;

/** The transports of a route: the clarifying call's own (askClarifyTransportFor), with this call's settings. */
export function digBriefTransportFor(route: QuestionLanguagePaidRoute): DigBriefTransportFor | null {
  const transportFor = askClarifyTransportFor(route);
  return transportFor === null ? null : (onUsage) => transportFor(onUsage, DIG_BRIEF_MODEL_SETTINGS);
}

const WINDOWS = Object.freeze({ hourMs: 3_600_000, dayMs: 86_400_000 });
/** A finished brief waits ten minutes from when it came; past `entries` the oldest goes (its person's next opening is a new call). */
const CACHE = Object.freeze({ ttlMs: 10 * 60_000, entries: 2_000 });
/** The most briefs being written at once: past it a new opening makes no call and gets the point's own words, and nobody is charged. */
const RUNNING_MAX = 2_000;
const PEOPLE_MAX = 20_000;
const RECORD_LATCHING_CODES: ReadonlySet<string> = new Set(["42501", "42883", "23514"]);
const RECORD_FAILURES_IN_A_ROW = 3;
/** The reservation's refusal of a request whose session is no longer the person's (0171): this request's alone, never the breaker's. */
const REQUEST_OWNER_MISMATCH = "REQUEST_OWNER_MISMATCH";

export type DigBriefFallback = "RATE_LIMITED" | "BUSY" | "DEADLINE" | "TRANSPORT" | "UNREADABLE" | "RECORD_DOWN" | "REQUEST_OWNER_MISMATCH";

/** Whether the dig's window is still open, asked once when the brief is there. Absent (a caller that hands the brief on itself): it is received. */
export type DigBriefListener = Pick<AskClarifyListener, "listening">;

export interface DigBriefPort {
  /**
   * `funding`: what funds this person now (the room's answer); a team member's call names its grant. `madeFor`: the dig box the call is made
   * for, recorded with its charge; it changes no brief, and one reused is no call and no charge. `listener`: it decides who pays (Money).
   */
  read(ownerRef: string, material: DigBriefMaterial, funding: FundingBasis | null, madeFor: MadeFor, listener?: DigBriefListener): Promise<DigBriefResponse>;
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

/** The slip order: a reply code cannot read is asked again once, with a code and a path only. `at`: which try gave the brief (0 for the first). */
async function readWithRecovery(material: DigBriefMaterial, transport: FastCheckTransport, signal: AbortSignal): Promise<Readonly<{ brief: DigBrief; at: number }> | null> {
  const packet: PromptPacket = framedDigBrief(material);
  const first = readDigBriefReply(await transport({ packet, signal }));
  if (first !== null) return { brief: first, at: 0 };
  const second = readDigBriefReply(await transport({ packet: appendFramedRejection(packet, { code: "DIG_BRIEF_REPLY_UNREADABLE", path: "reply" }), signal }));
  return second === null ? null : { brief: second, at: 1 };
}

/** A brief still being written, and how one more opening of the same window waits for it. */
type RunningBrief = Readonly<{ answer: Promise<DigBriefResponse>; join(listener: DigBriefListener | undefined): void; paidBy: MadeFor }>;

export function createDigBrief(deps: Readonly<{
  /** The register's abuseLimits row for the clarifying call: the same bounds, counted apart. */
  limits: Readonly<{ perHour: number; perDay: number }>;
  /** Null: this deployment has no paid AI for it (local mode, no gate, no key, no writer). */
  transportFor: DigBriefTransportFor | null;
  /** The person's writer (0144), on the system login. A failure stops the calls; it never fails the page. */
  record: (entry: AskClarifyChargeEntry) => Promise<void>;
  /** The site's writer (0118), the clarifying call's own, for every try the person does not pay for. Its failure counts as `record`'s does, but for a cost that is only counted (`countOnly`). */
  recordSite: (entry: LanguageCheckSpendEntry) => Promise<void>;
  /** Before each paid call, on the request's connection: the charge id it will be recorded under, reserved for the person (0171). */
  reserve: (entry: Readonly<{ spendId: string; ownerRef: string }>) => Promise<void>;
  /** Called as a reading that names its try begins; what it returns, once a call of it has its charge written (start-step/before-start.ts). */
  making?: BeforeStartLinks["making"];
  /** Called when a box is given the brief another box's calls paid for: the dig of either takes them. */
  reused?: BeforeStartLinks["reused"];
  clock: () => Date;
  report: (line: AskClarifyReportLine) => void;
  /** The setting: how long the whole call may run (the register's askClarifyPolicy row; absent, its start value). */
  deadlineMs?: number;
  newId?: () => string;
}>): DigBriefPort {
  const deadlineMs = deps.deadlineMs ?? DIG_BRIEF_LIMIT_MS;
  // The call asks with the newest sealed version.
  if (DIG_BRIEF_V2_SEALED_CONTRACTS.at(-1)?.contractId !== DIG_BRIEF_CONTRACT_ID) throw new TypeError("DIG_BRIEF_CONTRACT_NOT_SEALED");
  const cacheKey = randomBytes(32);
  const cache = new Map<string, Readonly<{ at: number; answer: DigBriefResponse; paidBy: MadeFor }>>();
  const running = new Map<string, RunningBrief>();
  const calls = new Map<string, number[]>();
  const newId = deps.newId ?? randomUUID;
  let recordDown = false;
  /** In a row, each writer its own: one that still works never hides that the other does not. */
  const recordFailures = { person: 0, site: 0 };
  const recordFailed = (failure: unknown, whose: "person" | "site"): void => {
    const code = typeof failure === "object" && failure !== null && "code" in failure ? String(failure.code) : "";
    recordFailures[whose] += 1;
    if (RECORD_LATCHING_CODES.has(code) || recordFailures[whose] >= RECORD_FAILURES_IN_A_ROW) recordDown = true;
  };
  /** One try's cost, once: on the person's quota under the id reserved for it, or the site's own (`payer`: the person and what funds them, or null). Never throws. */
  const charge = async (one: Readonly<{ spendId: string; tryRef: string | null; usage: FastCheckUsage; on: string }>,
    payer: Readonly<{ ownerRef: string; funding: FundingBasis | null }> | null): Promise<void> => {
    const { spendId, tryRef, usage, on } = one;
    try {
      const price = hostedLanguageCheckPrice(DIG_BRIEF_MODEL_SETTINGS.priceMicrosUsdPerMillionTokens, DIG_BRIEF_MODEL_SETTINGS.model, usage.inputTokens);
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
      deps.report({ event: "api.dig_brief.charge_unrecorded", code: "RECORD_DOWN" });
    }
  };
  const fallback = (code: DigBriefFallback, told: Omit<AskClarifyReportLine, "event" | "code"> = { ms: 0, tries: 0 }): DigBriefResponse => {
    deps.report({ event: "api.dig_brief.none", code, ...told });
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
  const startRead = (transportFor: DigBriefTransportFor, key: string, now: number, ownerRef: string, material: DigBriefMaterial,
    funding: FundingBasis | null, madeFor: MadeFor, listener: DigBriefListener | undefined): RunningBrief => {
    const refused = (code: DigBriefFallback): RunningBrief => Object.freeze({ answer: Promise.resolve(fallback(code)), join: () => undefined, paidBy: madeFor });
    if (recordDown) return refused("RECORD_DOWN");
    if (running.size >= RUNNING_MAX) return refused("BUSY");
    if (!admitted(ownerRef, now)) return refused("RATE_LIMITED");
    const { tryRef } = madeFor;
    // What the person pays of this reading is of the Start that comes while it runs, the second try of an unreadable reply too, also when that begins after it.
    const written = tryRef === null ? undefined : deps.making?.(tryRef);
    const unsent: { code: "REQUEST_OWNER_MISMATCH" | "RECORD_DOWN" | null } = { code: null };
    /** The step's calls in their order, each with its cost once it is told; `ended`: who pays is decided, and what is told later is the site's. */
    const tries: { readonly spendId: string; readonly tryRef: string | null; usage: FastCheckUsage | null; on: string }[] = [];
    let ended = false;
    // Each paid call (the slip order may make two) under its own charge id, reserved before it is sent.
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
        if (ended) await charge({ ...one, usage }, null);
      })(input);
    };
    /** Who pays, once: the person for the try whose brief they got, at the size the vendor named; the site for all the others. */
    const settle = async (theirs: number | null): Promise<void> => {
      // The costs told so far, taken in the same moment: one told from here on is recorded where it is told, and none twice.
      ended = true;
      const told = tries.map((one) => ({ ...one }));
      for (const [at, { usage, ...one }] of told.entries()) {
        if (usage !== null) await charge({ ...one, usage }, at === theirs && !usage.projected ? { ownerRef, funding } : null);
      }
      if (theirs !== null) await written?.();
    };
    const startedAt = performance.now();
    const listeners: Readonly<{ one: DigBriefListener | undefined; since: number }>[] = [{ one: listener, since: startedAt }];
    const took = (): number => Math.round(performance.now() - startedAt);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadlineMs);
    const abandoned = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("DIG_BRIEF_DEADLINE")), { once: true });
    });
    const readOnce = async (): Promise<DigBriefResponse> => {
      let read: Awaited<ReturnType<typeof readWithRecovery>>;
      try {
        read = await Promise.race([readWithRecovery(material, transport, controller.signal), abandoned]);
      } catch (failure) {
        const ms = took();
        await settle(null);
        return controller.signal.aborted && unsent.code === null ? fallback("DEADLINE", { ms, tries: tries.length })
          : fallback(unsent.code ?? "TRANSPORT", { cause: typedCodeOf(failure) ?? "UNKNOWN", ms, tries: tries.length });
      } finally {
        clearTimeout(timer);
      }
      const ms = took();
      if (read === null) {
        await settle(null);
        return fallback("UNREADABLE", { ms, tries: tries.length });
      }
      const answer: DigBriefResponse = Object.freeze({ source: "AI", brief: read.brief });
      const received = listeners.some(({ one, since }) => one?.listening === undefined
        || (performance.now() - since < DIG_BRIEF_PAGE.stopsWaitingMs && one.listening()));
      await settle(received ? read.at : null);
      deps.report({ event: "api.dig_brief.answered", code: "AI", cause: received ? "RECEIVED" : "NOBODY", ms, tries: tries.length });
      cache.set(key, Object.freeze({ at: deps.clock().getTime(), answer, paidBy: { tryRef } }));
      if (cache.size > CACHE.entries) cache.delete(cache.keys().next().value!);
      return answer;
    };
    return Object.freeze({ answer: readOnce(), join: (one: DigBriefListener | undefined): void => { listeners.push({ one, since: performance.now() }); }, paidBy: madeFor });
  };
  return Object.freeze({
    async read(ownerRef: string, material: DigBriefMaterial, funding: FundingBasis | null, madeFor: MadeFor, listener?: DigBriefListener): Promise<DigBriefResponse> {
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
        joined.join(listener);
        return joined.answer;
      }
      const reading = startRead(transportFor, key, now, ownerRef, material, funding, madeFor, listener);
      running.set(key, reading);
      const over = (): void => { if (running.get(key) === reading) running.delete(key); };
      void reading.answer.then(over, over);
      return reading.answer;
    }
  });
}
