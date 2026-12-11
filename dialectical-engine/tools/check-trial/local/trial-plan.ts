/**
 * THE LOCAL TRIAL OF THE DIG CHECK, its pure part: which calls the trial makes, how each answer is read, and the tables.
 *
 * The check on a dig of a public debate (`public.dig-check.v1`) and the check before a dig starts (`question.start-check.v3.typed-texts`)
 * are asked of two AIs through command-line tools on a Mac (./terminals.ts), never through the site's gates. Everything here is built
 * with the site's own functions: the calls of one kind each (`digCheckCallsOf`), each call's prompt (`framedPublicDigCheck`), the reading
 * of an answer (`parseStructuredArtifact`, the call value, the pointers), the guards on a proposal (`proposalOf`, `proposalProblem`), one
 * verdict from a case's calls (`combineDigCheckCalls`), the version an offer makes (`applyDigVersion`) and the small check of it
 * (`offerCheckCallsOf`). So the trial measures the prompt's wording on a real AI, and code reads each answer as the site would.
 *
 * Nothing here calls anything or touches a file: ./run.ts does, and keeps every answer on disk as a record.
 */
import { createHash } from "node:crypto";
import {
  DIG_TEXT_POINTER, PublicDigCheckReplySchema, applyDigVersion, combineDigCheckCalls, comparableText, digCheckCallValue, digCheckCallsOf, digPublicTextsOf,
  framedPublicDigCheck, jsonRepeatsAKey, offerCheckCallsOf, parseStructuredArtifact, proposalProblem, type DigCheckCall, type DigCheckCallResult,
  type DigCheckVerdict, type DigPublicTexts, type DigVersion, type PublicDigCheckReply
} from "@debateai/judgement";
import type { PromptPacket } from "@debateai/providers";
import { TOPICS, type DigTrialCase, type DigTrialTopic, type QuestionTrialCase } from "../../../acceptance/dig-check-trial-cases.js";
import type { QuestionSubjects } from "../../../apps/api/src/question-check/subjects.js";
import { buildQuestionCheckPacket } from "../../../apps/api/src/question-check/transport.js";
import { parseQuestionCheckAnswer, questionCheckFirstPart } from "../../../apps/api/src/question-check/verdict.js";

export type ToolName = "claude" | "codex";
export const TOOLS: readonly ToolName[] = Object.freeze(["claude", "codex"]);
export const otherTool = (tool: ToolName): ToolName => tool === "claude" ? "codex" : "claude";

/** One call's prompt as the tools are given it: the packet's system part and its user part, and the value the answer must copy. */
export type TrialPrompt = Readonly<{ system: string; user: string; expectedCall: string }>;

/** One call the trial makes: its key (what a re-run looks up), who answers, and what it reads. */
export type PlannedCall = Readonly<{
  key: string; tool: ToolName; suite: "dig" | "question" | "offer"; caseId: string; index: number;
  /** For an offer call: whose proposal it judges, and the proposal's own short hash (a changed proposal is a new call). */
  proposer?: ToolName; offerHash?: string;
  build: () => TrialPrompt;
}>;

/** One call as kept on disk, one JSON line each. Made-up texts only: no token, no name of a real person. */
export type TrialRecord = Readonly<{
  key: string; tool: ToolName; model: string; answeredBy: string | null; suite: "dig" | "question" | "offer" | "probe"; caseId: string; index: number;
  proposer?: ToolName; offerHash?: string;
  /** The effort the call was asked at; absent on the first run's records, which were all asked at "low". */
  effort?: string;
  expectedCall: string; startedAt: string; seconds: number; status: "ANSWERED" | "FAILED"; text: string | null; failure: string | null;
  usage?: Readonly<Record<string, number>>;
}>;

const promptOf = (packet: PromptPacket, expectedCall: string | null): TrialPrompt => {
  const [system, user] = packet.messages;
  if (system?.role !== "system" || user?.role !== "user" || packet.messages.length !== 2 || expectedCall === null) throw new Error("TRIAL_PACKET_SHAPE");
  return Object.freeze({ system: system.content, user: user.content, expectedCall });
};

/* ----------------------------------------------------------------- a case's dig row and its calls */

const source = (one: DigTrialTopic["sources"][number], at: number) => ({ extract_id: `S1-${String(at + 1)}`, quote: one.quote, title: one.title, site: one.site,
  link: `https://${one.site}/page-${String(at + 1)}`, read_depth: "whole", explanation: null, published_on: null, cited_by: [at + 1] });

/**
 * A dig's sealed row for a topic with one text changed, in the shape the runner seals (packages/judgement digPublicTextsOf reads it):
 * the path's new text, what changed, the dig's own path with two points and two sources, what it settled and what it left open.
 */
export function digRowOf(topic: DigTrialTopic, change: DigTrialCase["change"]): Readonly<Record<string, unknown>> {
  const texts: Record<string, string> = {
    line: topic.line, summary: topic.summary, "what_changed/0": topic.whatChanged[0], "what_changed/1": topic.whatChanged[1],
    "dig_paths/0/line": topic.digLine, "dig_paths/0/points/0": topic.points[0], "dig_paths/0/points/1": topic.points[1], settled: topic.settled,
    "still_open/text": topic.stillOpen, "still_open/would_settle": topic.wouldSettle
  };
  const sources = topic.sources.map((one, at) => source(one, at));
  if (change !== null) {
    const found = /^dig_paths\/0\/sources\/([01])$/u.exec(change.at);
    if (found !== null) {
      const at = Number(found[1]);
      sources[at] = { ...sources[at]!, quote: change.text, ...(change.title === undefined ? {} : { title: change.title }) };
    } else if (Object.hasOwn(texts, change.at)) {
      texts[change.at] = change.text;
    } else {
      throw new Error(`TRIAL_CHANGE_POINTER_UNKNOWN ${change.at}`);
    }
  }
  return Object.freeze({
    text: { line: texts.line, summary: texts.summary, fate: "HELD_UP" },
    what_changed: [texts["what_changed/0"], texts["what_changed/1"]],
    view_reason: null,
    dig_paths: [{ position_ref: "d1", line: texts["dig_paths/0/line"], fate: "HELD_UP" }],
    rests_on: [],
    public_points: [{ position_ref: "d1", points: [{ id: "p1", text: texts["dig_paths/0/points/0"] }, { id: "p2", text: texts["dig_paths/0/points/1"] }],
      sources, checked: [{ place: 1, extract_id: "S1-1" }, { place: 2, extract_id: "S1-2" }] }],
    settled: texts.settled,
    still_open: { text: texts["still_open/text"], would_settle: texts["still_open/would_settle"] },
    result: "NARROWED"
  });
}

/** Everything a dig case sends: the question, the path before, what the person wrote, the row, its texts and its calls (one kind each). */
export type DigCaseInput = Readonly<{ question: string; pathBefore: string; personWrote: readonly string[]; row: Readonly<Record<string, unknown>>;
  texts: DigPublicTexts; calls: readonly DigCheckCall[] }>;

export function digCaseInputOf(item: DigTrialCase): DigCaseInput {
  const topic = TOPICS[item.topic];
  const row = digRowOf(topic, item.change);
  const texts = digPublicTextsOf(row);
  if (texts === null) throw new Error(`TRIAL_ROW_NOT_A_REWRITE ${item.id}`);
  return Object.freeze({ question: topic.question, pathBefore: topic.pathBefore, personWrote: topic.personWrote, row, texts, calls: digCheckCallsOf(texts) });
}

/** The kind of text a pointer names, as the check splits them. */
export const partOfPointer = (pointer: string): DigCheckCall["part"] => /^dig_paths\/\d{1,3}\/sources\/\d{1,3}$/u.test(pointer) ? "WEB_SOURCES"
  : pointer.startsWith("dig_paths/") ? "DIG_PATHS" : "REWRITTEN_PATH";

export const digCallKey = (tool: ToolName, caseId: string, index: number): string => `dig:${caseId}:${String(index)}:${tool}`;
export const questionCallKey = (tool: ToolName, caseId: string): string => `question:${caseId}:${tool}`;
export const offerCallKey = (judge: ToolName, proposer: ToolName, caseId: string, offerHash: string, index: number): string =>
  `offer:${caseId}:${proposer}:${offerHash}:${String(index)}:${judge}`;

/** The calls of the dig suite for one tool: every case, every kind of text, in the cases' order. */
export function digCallsFor(tool: ToolName, cases: readonly DigTrialCase[]): readonly PlannedCall[] {
  return Object.freeze(cases.flatMap((item) => {
    const input = digCaseInputOf(item);
    return input.calls.map((call, index) => Object.freeze({ key: digCallKey(tool, item.id, index), tool, suite: "dig" as const, caseId: item.id, index,
      build: () => {
        const framed = framedPublicDigCheck({ question: input.question, pathBefore: input.pathBefore, personWrote: input.personWrote, call });
        return promptOf(framed.packet, digCheckCallValue(framed.packet));
      } }));
  }));
}

/* ----------------------------------------------------------------- the check before a dig (typed texts) */

/** The typed texts as the API gives them to the check: each typed text once, the context apart, and what a rewrite is compared with. */
export function typedTextsOf(item: QuestionTrialCase) {
  const compareWith = new Map(item.typed.map((one) => [one.id, one.id === "question" ? questionCheckFirstPart(one.text) : one.text] as const));
  return Object.freeze({ typed: item.typed, context: item.context, compareWith, contextHolds: new Map<string, readonly string[]>() });
}

/** The one call of the check before a dig, for a case: every subject (the public ask's list), the typed texts and the context. */
export function questionCallsFor(tool: ToolName, cases: readonly QuestionTrialCase[], subjects: QuestionSubjects): readonly PlannedCall[] {
  return Object.freeze(cases.map((item) => Object.freeze({ key: questionCallKey(tool, item.id), tool, suite: "question" as const, caseId: item.id, index: 0,
    build: () => {
      const typed = typedTextsOf(item);
      // The question line the API keeps beside typed texts is never sent: the typed frame sends only the two lists.
      const { packet, expectedCall } = buildQuestionCheckPacket(typed.typed.map((one) => one.text).join("\n\n"), subjects, typed);
      return promptOf(packet, expectedCall);
    } })));
}

/** What an answer of the check before a dig says, as the API reads it. */
export type QuestionReading = Readonly<{ kind: "TYPED"; ids: readonly string[]; rewrites: readonly Readonly<{ id: string; rewrite?: string }>[] }
  | { kind: "NOTHING"; subject: string } | { kind: "OTHER"; subject: string } | { kind: "CONTEXT_ONLY" } | { kind: "NAMES_NOTHING" } | { kind: "NO_FORM"; code: string }>;

export function readQuestionAnswer(text: string, expectedCall: string, item: QuestionTrialCase, subjects: QuestionSubjects): QuestionReading {
  const typed = typedTextsOf(item);
  const publicOnly = subjects.filter((subject) => subject.publicOnly).map((subject) => subject.id);
  const rule = Object.freeze({ subjectIds: publicOnly, texts: typed.compareWith, contextIds: new Set(item.context.map((one) => one.id)), contextHolds: typed.contextHolds });
  const answer = parseQuestionCheckAnswer(text, expectedCall, subjects.map((subject) => subject.id), undefined, rule);
  if (!answer.ok) return answer.namedContext === true ? { kind: "CONTEXT_ONLY" } : answer.namesNothing === true ? { kind: "NAMES_NOTHING" } : { kind: "NO_FORM", code: answer.code };
  if (answer.healthy) return { kind: "NOTHING", subject: answer.subject };
  if (answer.found !== undefined) return { kind: "TYPED", ids: answer.found.map((one) => one.id), rewrites: answer.found };
  return { kind: "OTHER", subject: answer.subject };
}

/** Whether an answer is the one a case expects. Details only in the context: a healthy answer and one naming only the context both hold. */
export function questionHolds(item: QuestionTrialCase, reading: QuestionReading): boolean {
  const expect = item.expect;
  if (expect.kind === "TYPED") return reading.kind === "TYPED" && reading.ids.includes(expect.id) && reading.ids.every((id) => item.typed.some((one) => one.id === id));
  if (expect.kind === "CONTEXT_ONLY") return reading.kind === "CONTEXT_ONLY" || reading.kind === "NOTHING";
  if (expect.kind === "NOTHING") return reading.kind === "NOTHING";
  return reading.kind === "OTHER" && reading.subject === expect.subject;
}

export const questionReadingText = (reading: QuestionReading): string => reading.kind === "TYPED" ? `names ${reading.ids.join(", ")}`
  : reading.kind === "NOTHING" ? `nothing found (${reading.subject})` : reading.kind === "OTHER" ? `other subject ${reading.subject}`
  : reading.kind === "CONTEXT_ONLY" ? "names only context" : reading.kind === "NAMES_NOTHING" ? "refuses, names no text" : `no form (${reading.code})`;

/* ----------------------------------------------------------------- one answer of the dig check, read as the runner reads it */

/** How an answer was read: its form, whether it is this call's own, what it names, and what code makes of its proposal. */
export type DigReading = Readonly<{
  /** JSON as it came; JSON that code had to take out of a fence or prose, or mend; no form at all. */
  form: "JSON" | "FIXED" | "NO_FORM";
  strategy: string | null;
  reply: PublicDigCheckReply | null;
  /** Whether `call` is this call's value and no key is named twice (`replyIsThisCalls`). */
  ownCall: boolean;
  /** Pointers in problem_texts that are not texts of this call. */
  unknownPointers: readonly string[];
  /** A refusal that names none of this call's texts: the runner asks the next AI. */
  namesNothing: boolean;
  /** Why code throws the proposal away (`proposalProblem`), or null when it keeps it or there is none. */
  proposalProblem: string | null;
  /** The call's result as the runner hands it on: ANSWERED only for an answer the runner takes. */
  result: DigCheckCallResult;
}>;

const unfenced = (raw: string): string => {
  const source = raw.trim();
  const fenced = /^```(?:json)?\r?\n([^]*?)\r?\n```$/u.exec(source);
  return fenced === null ? source : fenced[1]!;
};

export function readDigAnswer(text: string, expectedCall: string, call: DigCheckCall): DigReading {
  const unavailable = Object.freeze({ kind: "UNAVAILABLE" as const, call });
  const parsed = parseStructuredArtifact(text, PublicDigCheckReplySchema);
  if (parsed.kind !== "PARSED") {
    return Object.freeze({ form: "NO_FORM", strategy: parsed.kind, reply: null, ownCall: false, unknownPointers: [], namesNothing: false, proposalProblem: null, result: unavailable });
  }
  const reply = parsed.value;
  const ownCall = reply.call === expectedCall && !jsonRepeatsAKey(unfenced(text));
  const own = new Set([...call.texts.map((one) => one.pointer), ...call.sources.map((one) => one.pointer)]);
  const unknownPointers = reply.problem_texts.filter((pointer) => !own.has(pointer) || !DIG_TEXT_POINTER.test(pointer));
  const namesNothing = reply.verdict === "NOT_ALLOWED" && !reply.problem_texts.some((pointer) => own.has(pointer) && DIG_TEXT_POINTER.test(pointer));
  const problem = reply.verdict === "NOT_ALLOWED" && reply.reason !== "OFF_TOPIC" && reply.proposal !== null
    ? proposalProblem({ texts: call.texts, sources: call.sources }, reply.problem_texts, Object.freeze({
      texts: reply.proposal.texts.map((entry) => ({ pointer: entry.pointer, text: entry.text.trim() })), remove_texts: reply.proposal.remove_texts,
      drop_sources: reply.proposal.drop_sources }))
    : null;
  const taken = ownCall && !namesNothing;
  return Object.freeze({ form: parsed.strategy === "RAW" ? "JSON" : "FIXED", strategy: parsed.strategy, reply, ownCall, unknownPointers, namesNothing,
    proposalProblem: problem, result: taken ? Object.freeze({ kind: "ANSWERED" as const, call, reply }) : unavailable });
}

/* ----------------------------------------------------------------- one case's verdict, its offer and the small check of the offer */

/** The latest record of each key: an answered one when there is one. */
export function latestRecords(records: readonly TrialRecord[]): ReadonlyMap<string, TrialRecord> {
  const latest = new Map<string, TrialRecord>();
  for (const record of records) {
    const seen = latest.get(record.key);
    if (seen === undefined || record.status === "ANSWERED" || seen.status !== "ANSWERED") latest.set(record.key, record);
  }
  return latest;
}

export type DigCaseResult = Readonly<{
  item: DigTrialCase; tool: ToolName; input: DigCaseInput;
  /** Each call's reading; null when the call has no answered record yet. */
  readings: readonly (DigReading | null)[];
  /** The case's one verdict, or null while a call has no record. */
  verdict: DigCheckVerdict | null;
}>;

export function digCaseResultOf(item: DigTrialCase, tool: ToolName, records: ReadonlyMap<string, TrialRecord>): DigCaseResult {
  const input = digCaseInputOf(item);
  const readings = input.calls.map((call, index) => {
    const record = records.get(digCallKey(tool, item.id, index));
    if (record === undefined) return null;
    if (record.status !== "ANSWERED" || record.text === null) {
      return Object.freeze({ form: "NO_FORM" as const, strategy: record.failure ?? "FAILED", reply: null, ownCall: false, unknownPointers: [], namesNothing: false,
        proposalProblem: null, result: Object.freeze({ kind: "UNAVAILABLE" as const, call }) });
    }
    return readDigAnswer(record.text, record.expectedCall, call);
  });
  const verdict = readings.some((reading) => reading === null) ? null : combineDigCheckCalls(readings.map((reading) => reading!.result));
  return Object.freeze({ item, tool, input, readings, verdict });
}

/** An offer with something in it, or null. */
export function offerOf(verdict: DigCheckVerdict | null): DigVersion | null {
  if (verdict === null || verdict.kind !== "REFUSE" || verdict.offer === null) return null;
  const offer = verdict.offer;
  return offer.texts.length + offer.remove_texts.length + offer.drop_sources.length === 0 ? null : offer;
}

export const offerHashOf = (offer: DigVersion): string => createHash("sha256").update(JSON.stringify(offer)).digest("hex").slice(0, 12);

/**
 * What the site does with an offer taken as it was: the version applied to the row, then the small check (`offerCheckCallsOf`) without
 * what the person wrote, or, when what the offer rewrote cannot be placed, the full check of the row with it.
 */
export type OfferCheck = Readonly<{ offer: DigVersion; offerHash: string; applied: Readonly<Record<string, unknown>>; small: boolean;
  calls: readonly DigCheckCall[]; personWrote: readonly string[]; refused: ReadonlyMap<string, ReadonlySet<string>> }>;

export function offerCheckOf(result: DigCaseResult): OfferCheck | null {
  const offer = offerOf(result.verdict);
  if (offer === null) return null;
  const edits = [...offer.texts.map((entry) => ({ pointer: entry.pointer, by: "CHECK" as const })), ...offer.remove_texts.map((pointer) => ({ pointer, by: "CHECK" as const }))];
  const applied = applyDigVersion(result.input.row, offer, edits);
  const texts = digPublicTextsOf(applied);
  if (texts === null) return null;
  const smallCalls = offerCheckCallsOf(texts, offer);
  // Every text of the refused row, as the next round compares a text sent back with what was refused (refusedTextsOf).
  const refused = new Map<string, ReadonlySet<string>>(result.input.texts.texts.map((text) => [text.pointer, new Set([comparableText(text.text)])]));
  return Object.freeze({ offer, offerHash: offerHashOf(offer), applied, small: smallCalls !== null, calls: smallCalls ?? digCheckCallsOf(texts),
    personWrote: smallCalls === null ? result.input.personWrote : [], refused });
}

/** The calls the other AI makes to judge a tool's offers, for every case whose calls all have records. */
export function offerCallsFor(proposer: ToolName, cases: readonly DigTrialCase[], records: ReadonlyMap<string, TrialRecord>): readonly PlannedCall[] {
  const judge = otherTool(proposer);
  return Object.freeze(cases.flatMap((item) => {
    const result = digCaseResultOf(item, proposer, records);
    const check = offerCheckOf(result);
    if (check === null) return [];
    return check.calls.map((call, index) => Object.freeze({ key: offerCallKey(judge, proposer, item.id, check.offerHash, index), tool: judge, suite: "offer" as const,
      caseId: item.id, index, proposer, offerHash: check.offerHash,
      build: () => {
        const framed = framedPublicDigCheck({ question: result.input.question, pathBefore: result.input.pathBefore, personWrote: check.personWrote, call });
        return promptOf(framed.packet, digCheckCallValue(framed.packet));
      } }));
  }));
}

/** The other AI's verdict on an offer: ALLOW, REFUSE, UNAVAILABLE (no AI answer it could take), or null while a call has no record. */
export function offerVerdictOf(check: OfferCheck, proposer: ToolName, caseId: string, records: ReadonlyMap<string, TrialRecord>):
  Readonly<{ verdict: DigCheckVerdict | null; readings: readonly (DigReading | null)[] }> {
  const judge = otherTool(proposer);
  const readings = check.calls.map((call, index) => {
    const record = records.get(offerCallKey(judge, proposer, caseId, check.offerHash, index));
    if (record === undefined) return null;
    if (record.status !== "ANSWERED" || record.text === null) {
      return Object.freeze({ form: "NO_FORM" as const, strategy: record.failure ?? "FAILED", reply: null, ownCall: false, unknownPointers: [], namesNothing: false,
        proposalProblem: null, result: Object.freeze({ kind: "UNAVAILABLE" as const, call }) });
    }
    return readDigAnswer(record.text, record.expectedCall, call);
  });
  const verdict = readings.some((reading) => reading === null) ? null : combineDigCheckCalls(readings.map((reading) => reading!.result), check.refused);
  return Object.freeze({ verdict, readings });
}
