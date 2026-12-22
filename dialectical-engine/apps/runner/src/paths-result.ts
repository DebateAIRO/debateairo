import { randomBytes as cryptoRandomBytes } from "node:crypto";
import { DebateResultSchema, type DebateResult } from "@debateai/contract";
import { QUESTION_LANGUAGE_FIELD, READER_FIELD, TypedDomainError, replyLanguageCheckFor } from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, buildFramedPrompt, buildFramedRepairPrompt, decodeModelJson, decodedRepairsOf, parsedWithRepairs, rememberingAcceptedReply,
  schemaFailureLocator, type ContentClassification, type FramedMaterialField, type ModelReplyFacts, type PromptContract, type PromptPacket,
  type ProviderCallRequest, type ProviderCallResult, type RejectedProviderContent, type SentPacketCount
} from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import {
  RESULT_BUILD_PROMPT_CONTRACT, RESULT_PROSE, RESULT_REPAIR_PROMPT_CONTRACT, ResultBuildReplySchema, ResultRepairReplySchema, answerUpdateCallSiteKey,
  reportOrdinaryRefWordsOf, resultCallSiteRole, resultReplyIssues, type ReportIndex, type ResultBuildReply, type ResultRepairReply, type StoryRoleMaker
} from "@debateai/story";
import { buildsOnOf, type AnswerSourceRef } from "./end-game.js";
import { endsThisCopy } from "./engine-judging.js";
import { engineContractHash } from "./engine-contracts.js";
import { closingRandomBytes } from "./investigation-close.js";
import {
  INVESTIGATION_REPORT_ROUND_TWO_ROOM_BYTES, dossierFieldsWith, dossierRefsOf, investigationReportGuard, type Dossier, type DossierInput
} from "./investigation-dossier.js";
import { isMonthPausedStop } from "./month-pause.js";
import { pathRewriteBodyBytes, pathRewriteBodyFits } from "./path-rewrite-material.js";
import { unarguedAmountLines } from "./result-amounts.js";

/**
 * Intent first, part 3a: THE RESULT BUILT AGAIN AFTER A DIG, and its repair, for a debate whose first answer was written by a release before
 * the end game (./end-game.ts), beside a result of its own. A first answer has no result any more. A reply is read by code before anyone sees
 * it (ResultBuildReplySchema, resultReplyIssues: every ref one the material gives, no ref in a text the person reads, no process talk; then
 * the question's language over RESULT_PROSE); a reply that fails is sent back with the follow-up sentence its issue names, the gateway's
 * repair. Logs codes, ids and counts only.
 */

/** The subject every result call names (its attempts' key): the same in every copy, so a resumed copy's replay book hands back its answer. */
export const PATHS_RESULT_SUBJECT = "paths-result";
export const PATHS_RESULT_TOO_LARGE = "PATHS_RESULT_TOO_LARGE" as const;
/** Migration 0160's bound on the gap round's sealed value (262144 bytes as text), which a result was given too. */
const PATH_RESULT_ROW_MAX_BYTES = 262_144;
/**
 * The most a result may be as plain JSON and still fit that row once sealed: the envelope writes the sealed bytes in base64 (4 bytes
 * for every 3), and 1 KiB is kept for the envelope's own members (its version, key id, nonce and tag).
 */
export const PATH_RESULT_PLAIN_MAX = Math.floor(PATH_RESULT_ROW_MAX_BYTES * 3 / 4) - 1024;

/**
 * Whether a result fits its row once stored: measured with every line of its parts listed as unargued (the most the amounts check
 * can add at the store point), so a result that fits here still fits whatever the check lists. A repair applies the same test
 * before it replaces a result.
 */
export function pathResultFitsRow(result: DebateResult): boolean {
  const largest = { ...result, unargued_amount_lines: result.parts.flatMap((part) => part.lines) };
  return Buffer.byteLength(JSON.stringify(largest), "utf8") <= PATH_RESULT_PLAIN_MAX;
}

type Log = (event: string, detail: Record<string, unknown>) => void;
type PageLinkOf = (pageId: string) => Promise<string | null>;

/**
 * Where a result call is asked and paid (Task 8): absent, the debate's own (`PATHS_RESULT_SUBJECT`, the served lane); after a dig, the
 * main-answer update's subject on the story lane, so the update's own send, replay book and money read it.
 */
export type ResultCallPlace = Readonly<{ subjectItemId?: string; lane?: "served" | "story" }>;

export type ResultMaterial = Readonly<{
  fields: readonly FramedMaterialField[];
  index: ReportIndex;
  /** The dossier's fields lead the packet (the Anthropic wire's cache mark). */
  sharedFieldCount: number;
  /** Whether the build was given `pages`. */
  pages: boolean;
  /** Every W-ref the material gives, to what it names. */
  sources: ReadonlyMap<string, AnswerSourceRef>;
  /** Decision 7: the texts the amounts check looks a result's amounts up in (`rebuildAmountSourcesOf`). */
  amountSources: readonly string[];
  /** The question's language check over the result's texts a person reads (RESULT_PROSE): the build's, and its repairs'. */
  languageCheck: (value: unknown) => readonly unknown[];
  /**
   * Part 3a, Task 8 (decision 12): a build after a dig (`rebuildResult`). `buildsOn` is the result served before the dig's: its pages come
   * first, then the pages the new reply rests on, no repeats, at most twelve (null stays null when the new reply names none). Absent: a
   * first build, whose pages are its reply's alone, and none when it was given no page.
   */
  afterDig?: Readonly<{ buildsOn: DebateResult["builds_on"] }>;
}>;

const field = (name: string, content: string): FramedMaterialField => Object.freeze({ name, content });
/** The rebuild's material over the update's dossier: each of the dossier's sources by its W-ref, and no page of its own. */
function materialOf(built: Dossier, fields: readonly FramedMaterialField[], extra: readonly FramedMaterialField[], amountSources: readonly string[],
  languageCheck: ResultMaterial["languageCheck"]): ResultMaterial {
  const sources = new Map<string, AnswerSourceRef>(built.sources.map((source, at) =>
    [`W${String(at + 1)}`, Object.freeze({ title: source.title, site: source.site, link: source.link })]));
  const index = built.material.index;
  const ordinary = new Set([...(index.ordinaryRefWords ?? []), ...reportOrdinaryRefWordsOf(extra.map((entry) => entry.content))]);
  return Object.freeze({
    fields,
    index: Object.freeze({ ...index, ordinaryRefWords: ordinary }),
    sharedFieldCount: built.material.sharedFieldCount ?? fields.length,
    pages: false, sources, amountSources, languageCheck
  });
}

/* ----------------------------------------------------------------- the call */

type Decided<R> = Readonly<{ classification: ContentClassification; value: R | null }>;
type ReplySchema<R> = Readonly<{ safeParse: (value: unknown) => { success: true; data: R } | { success: false; error: { message: string } } }>;

function decide<R extends ResultBuildReply | ResultRepairReply = ResultBuildReply>(content: string, reply: ModelReplyFacts | undefined, index: ReportIndex,
  language: (value: unknown) => readonly unknown[], schema: ReplySchema<R> = ResultBuildReplySchema as unknown as ReplySchema<R>): Decided<R> {
  const read = (value: unknown) => schema.safeParse(value);
  const decoded = decodeModelJson(content, reply, { trailingObjectAccepted: (value) => {
    const candidate = read(value);
    return candidate.success && resultReplyIssues(candidate.data, index).length === 0;
  } });
  if (!decoded.ok) return { classification: { parseStatus: "PARSE_FAILED", parseError: decoded.error }, value: null };
  const parsed = read(decoded.value);
  if (!parsed.success) return { classification: { parseStatus: "SCHEMA_FAILED", parseError: parsed.error.message }, value: null };
  const contentIssues = resultReplyIssues(parsed.data, index);
  const issues = contentIssues.length === 0 ? language(parsed.data) : contentIssues;
  if (issues.length > 0) return { classification: { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) }, value: null };
  return { classification: parsedWithRepairs(decodedRepairsOf(decoded)), value: parsed.data };
}

/** One result call's request (the build's or a repair's): its contract over `fields`, at `callSiteKey`, by `providerRef`, at `bound`. */
function resultRequest(input: Readonly<{ runId: string; providerRef: string; contract: PromptContract; fields: readonly FramedMaterialField[];
  sharedFieldCount: number; bound: Readonly<{ maxAttempts: number; tokenCeiling: number; deadlineMs: number }>; callSiteKey: string;
  randomBytes: (size: number) => Buffer; classifyContent: (content: string, reply?: ModelReplyFacts) => ContentClassification } & ResultCallPlace>): ProviderCallRequest {
  const framed = (() => {
    try {
      return buildFramedPrompt({ contract: input.contract, material: input.fields, randomBytes: input.randomBytes });
    } catch (error) {
      if (!(error instanceof TypedDomainError) || (error.code !== "PROMPT_FENCE_UNAVAILABLE" && error.code !== "PROMPT_CANARY_UNAVAILABLE")) throw error;
      return buildFramedPrompt({ contract: input.contract, material: input.fields });
    }
  })();
  const callSiteKey = input.callSiteKey;
  const bound = input.bound;
  return Object.freeze({
    runId: input.runId,
    subjectItemId: input.subjectItemId ?? PATHS_RESULT_SUBJECT,
    callSiteKey,
    // A call at a key that is not the result's own (after a dig, Task 8's ANSWER_UPDATE:RESULT:1 and RESULT_REPAIR:1) writes the result too.
    role: resultCallSiteRole(callSiteKey) ?? "SYNTHESIZER",
    lane: input.lane ?? "served",
    preferredResponseFormat: "json_object" as const,
    bound: { maxAttempts: bound.maxAttempts, tokenCeiling: bound.tokenCeiling, deadlineMs: bound.deadlineMs },
    contractHash: engineContractHash(),
    providerRef: input.providerRef,
    packet: framed.packet,
    sharedFirstFieldCount: input.sharedFieldCount,
    // Decision 28: near the line the gateway asks the vendor's own count too, for each attempt as sent.
    sentInputTokensBelow: ANTHROPIC_TOKEN_COUNT.line,
    classifyContent: input.classifyContent,
    // The follow-up sentence the refusal names (an unknown ref, a ref in a text, process talk, the language), the report's own.
    buildRepairPacket: (rejected: RejectedProviderContent): PromptPacket => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)),
    vendorPacketOf: (recorded: PromptPacket, count?: SentPacketCount) => investigationReportGuard(recorded, count)
  });
}

/* ----------------------------------------------------------------- what testing changed, the repair (Task 5) */

/**
 * Decision 11: what testing changed, as stored: a repair's sentence; after an earlier repair that changed the result too, the earlier's
 * then this one's, one space between (each reply holds at most RESULT_REPAIR_TESTING_CHANGED_MAX_CHARS, so the two fit the result's limit).
 */
export function joinTestingChanged(earlier: string | null, added: string): string {
  return earlier === null ? added : `${earlier} ${added}`;
}

/** One objection a repair answers: what was found, why and the fix (a check's objection gives the first alone). */
export type ResultFinding = Readonly<{ found: string; why: string | null; fix: string | null }>;

export const PATHS_RESULT_REPAIRED = "PATHS_RESULT_REPAIRED" as const;
export const PATHS_RESULT_REPAIR_FAILED = "PATHS_RESULT_REPAIR_FAILED" as const;

/** The fields every step's material ends with (the reader's, then the locked language's): a repair's own fields go before them. */
const CLOSING_FIELDS: ReadonlySet<string> = new Set([READER_FIELD, QUESTION_LANGUAGE_FIELD]);

/**
 * The build's material, then the result as the reply that wrote it gave it (its parts, its two lists and the refs it rests on) and the
 * findings, then the closing fields.
 */
function repairFieldsOf(fields: readonly FramedMaterialField[], result: DebateResult, restsOn: readonly string[],
  findings: readonly ResultFinding[]): readonly FramedMaterialField[] {
  let at = fields.length;
  while (at > 0 && CLOSING_FIELDS.has(fields[at - 1]!.name)) at -= 1;
  return Object.freeze([...fields.slice(0, at),
    field("result", JSON.stringify({ parts: result.parts, not_argued: result.not_argued, still_argued: result.still_argued, rests_on: restsOn })),
    field("findings", JSON.stringify(findings.map((finding) => ({ found: finding.found, why: finding.why, fix: finding.fix })))),
    ...fields.slice(at)]);
}

/**
 * Plan decisions 1, 4 and 11: THE RESULT IS REPAIRED, by one call: the builder (`builder`, called through `send`) at `callSiteKey`,
 * contract result.repair.v1 (wording K), over the build's own material, then `result` (the result as the reply that wrote it gave it, the
 * refs it rests on, `restsOn`, included) and `findings`. Its reply is read as the build's is (ResultRepairReplySchema, resultReplyIssues,
 * the question's language). The repaired result names the pages ITS reply rests on, resolved as the build resolves them (`buildsOnOf`, a
 * replacement, never a union; null when the build was given no page); harm stays the purpose lines'; what testing changed is joined after
 * the earlier's (`joinTestingChanged`); the amounts' list is left to the store point, which computes it last. Returned with the refs the
 * repair rests on, for a later repair. Null on any failure (a refusal, a provider failure, a result its row would refuse): the result stays
 * as it was. A stop that ends this copy leaves as it came (`endsCopy`; absent: the engine's and the month wall's).
 */
export async function repairPathsResult(input: Readonly<{
  runId: string;
  callSiteKey: string;
  send: (maker: StoryRoleMaker, request: ProviderCallRequest) => Promise<ProviderCallResult>;
  material: ResultMaterial;
  result: DebateResult;
  /** The refs the reply that wrote `result` rests on (the build's, or an earlier repair's). */
  restsOn: readonly string[];
  /** A page's address, as the build reads it. */
  pageLinkOf: PageLinkOf;
  findings: readonly ResultFinding[];
  builder: StoryRoleMaker;
  log: Log;
  endsCopy?: (error: unknown) => boolean;
} & ResultCallPlace>): Promise<Readonly<{ result: DebateResult; restsOn: readonly string[] }> | null> {
  const log: Log = (event, detail) => {
    try {
      input.log(event, { runId: input.runId, callSiteKey: input.callSiteKey, ...detail });
    } catch {
      // A failing log sink never costs the run its result.
    }
  };
  const endsCopy = input.endsCopy ?? ((error: unknown) => endsThisCopy(error) || isMonthPausedStop(error));
  try {
    const { material } = input;
    const read = (content: string, reply: ModelReplyFacts | undefined) =>
      decide(content, reply, material.index, material.languageCheck, ResultRepairReplySchema as unknown as ReplySchema<ResultRepairReply>);
    const reading = rememberingAcceptedReply((content, reply) => read(content, reply).classification);
    const request = resultRequest({ runId: input.runId, providerRef: input.builder.providerRef, contract: RESULT_REPAIR_PROMPT_CONTRACT,
      fields: repairFieldsOf(material.fields, input.result, input.restsOn, input.findings), callSiteKey: input.callSiteKey,
      sharedFieldCount: material.sharedFieldCount, bound: INVESTIGATION_REPORT_POLICY.answerBound,
      randomBytes: closingRandomBytes(cryptoRandomBytes(32)), classifyContent: reading.classifyContent,
      ...(input.subjectItemId === undefined ? {} : { subjectItemId: input.subjectItemId }), ...(input.lane === undefined ? {} : { lane: input.lane }) });
    const answered = await input.send(input.builder, request);
    const decided = read(answered.content, reading.acceptedAs(answered.content).reply);
    if (decided.value === null) {
      log(PATHS_RESULT_REPAIR_FAILED, { reason: decided.classification.parseStatus });
      return null;
    }
    const parsed = DebateResultSchema.safeParse({
      parts: decided.value.parts, still_argued: decided.value.still_argued, not_argued: decided.value.not_argued,
      testing_changed: joinTestingChanged(input.result.testing_changed, decided.value.testing_changed), unargued_amount_lines: [],
      builds_on: await buildsOnOf(decided.value.rests_on, material, input.pageLinkOf), harm: input.result.harm
    });
    if (!parsed.success) {
      log(PATHS_RESULT_REPAIR_FAILED, { reason: "RESULT_INVALID" });
      return null;
    }
    // A repaired result its row would refuse once sealed never replaces the one that fits.
    if (!pathResultFitsRow(parsed.data)) {
      log(PATHS_RESULT_TOO_LARGE, { parts: parsed.data.parts.length });
      return null;
    }
    log(PATHS_RESULT_REPAIRED, { parts: parsed.data.parts.length, buildsOn: parsed.data.builds_on?.length ?? null });
    return Object.freeze({ result: parsed.data, restsOn: Object.freeze([...decided.value.rests_on]) });
  } catch (error) {
    if (endsCopy(error)) throw error;
    log(PATHS_RESULT_REPAIR_FAILED, { reason: error instanceof TypedDomainError ? error.code : "CALL_FAILED" });
    return null;
  }
}

/* ----------------------------------------------------------------- after a dig (Task 8) */

/**
 * What a result is built again from after a dig, read with the root's material (`InvestigationCloseInput.resultBasis`): what the person
 * said the answer should give them (the brief) and, by each first-level path's map id (`DossierPath.ref`), what it settles now: its
 * stored `settled`, or for a path a dig rewrote since, its current line and summary in its place. A path that settles nothing is left out.
 */
export type ResultBasis = Readonly<{ brief: string; settled: readonly Readonly<{ ref: string; settled: string }>[];
  /** Decision 7 (Task 8 review, fix 4): each chosen path's root statement, as the root argued it; a source of the amounts check only. */
  roots: readonly string[] }>;

export const RESULT_REBUILT = "RESULT_REBUILT" as const;
export const RESULT_REBUILD_FAILED = "RESULT_REBUILD_FAILED" as const;
export const RESULT_REBUILD_TOO_LARGE = "RESULT_REBUILD_TOO_LARGE" as const;

/**
 * Decision 7 after a dig: what the amounts check looks the rebuilt result's amounts up in, from the update's own material: the question
 * line and the person's answers (place, time, purpose, the brief), what each path settles, every first-level path's line and summary as
 * the story and its newest text give them, the roots' own statements, the person's own words, its points and their quoted extracts, then each dig's picks, its
 * rewrite's texts, what it changed, what it settled, its own paths' statements, their points and quotes. Not the pages a person added
 * (no page is given to the rebuild), and not an amount the earlier result wrote that nobody argued (no source of itself).
 * Final review B-M1: the root's page extracts the first build was given are not in the update's material, so each line of the earlier
 * result the amounts check found argued (every line its `unargued_amount_lines` does not list) is a source: an amount the first build
 * took from a page stays argued when the rebuild writes it again, and an amount nobody argued stays listed.
 */
function rebuildAmountSourcesOf(input: DossierInput, basis: ResultBasis, earlier: DebateResult): readonly string[] {
  const question = input.question;
  const said = (text: string | null | undefined): string[] => (text === null || text === undefined ? [] : [text]);
  const unargued = new Set(earlier.unargued_amount_lines);
  return Object.freeze([
    ...earlier.parts.flatMap((part) => part.lines.filter((line) => !unargued.has(line))),
    question.line, ...said(question.place), ...said(question.time), ...said(question.purpose), basis.brief,
    ...basis.settled.map((entry) => entry.settled), ...basis.roots,
    ...input.first.paths.flatMap((path) => [path.storyLine, ...said(path.current?.line), ...said(path.current?.summary), ...(path.ownWords ?? []),
      ...path.points.map((entry) => entry.text), ...path.sources.map((source) => source.quote)]),
    ...input.digs.flatMap((dig) => [
      ...dig.picks.map((pick) => pick.text), ...said(dig.rewrite?.after?.line), ...said(dig.rewrite?.after?.summary), ...(dig.rewrite?.whatChanged ?? []),
      ...said(dig.result?.settled), ...(dig.ownMaterial?.paths ?? []).flatMap((path) => [path.statement, ...path.points.map((entry) => entry.text)]),
      ...(dig.ownMaterial?.sources ?? []).map((source) => source.quote)
    ])
  ]);
}

/**
 * Plan decisions 9 and 12 (Task 8): THE RESULT IS BUILT AGAIN AFTER A DIG, by one call before the main-answer update's writer: its writer
 * (`writer`, through the update's own `send`, so its replay book hands back an answer a copy that stopped already bought) at
 * `ANSWER_UPDATE:RESULT:1`, on the dig's run (`runId`), the update's own subject, the story lane; contract result.build.v1 over the
 * update's own dossier fields (`dossier`, fitted for the update), then `wanted` and `settled` (`basis`, each path by its A-ref), then the
 * closing fields; no `pages`: a dig's pages reach the build only through the dossier's sources. Over the size line with round two's room:
 * no call (RESULT_REBUILD_TOO_LARGE). The reply is read as the first build's; `builds_on` is the earlier result's pages first, then the
 * reply's (decision 12, `ResultMaterial.afterDig`); `harm` the earlier result's; nothing testing changed yet, no amounts listed (the
 * caller lists them on the result it stores, `amountSources`). Returned with its material and the refs it rests on, for the repair. Null on
 * any failure: the version then has no result and the earlier one stays served. A stop that ends this copy leaves as it came.
 */
export async function rebuildResult(input: Readonly<{
  runId: string;
  subjectItemId: string;
  input: DossierInput;
  dossier: Dossier;
  earlier: DebateResult;
  basis: ResultBasis;
  writer: StoryRoleMaker;
  send: (maker: StoryRoleMaker, request: ProviderCallRequest) => Promise<ProviderCallResult>;
  log: Log;
  endsCopy?: (error: unknown) => boolean;
}>): Promise<Readonly<{ result: DebateResult; material: ResultMaterial; restsOn: readonly string[] }> | null> {
  const log: Log = (event, detail) => {
    try {
      input.log(event, { runId: input.runId, ...detail });
    } catch {
      // A failing log sink never costs the update its result.
    }
  };
  const endsCopy = input.endsCopy ?? ((error: unknown) => endsThisCopy(error) || isMonthPausedStop(error));
  try {
    const brief = input.basis.brief.trim();
    if (brief === "") {
      log(RESULT_REBUILD_FAILED, { reason: "NO_BRIEF" });
      return null;
    }
    const pathRef = dossierRefsOf(input.input, []).pathRef;
    const settled = input.basis.settled.flatMap((entry) => {
      const ref = pathRef.get(entry.ref);
      return ref === undefined || entry.settled.trim() === "" ? [] : [{ ref, settled: entry.settled }];
    });
    const extra = [field("wanted", brief), field("settled", JSON.stringify(settled))];
    const fields = dossierFieldsWith(input.input, input.dossier, extra);
    const packet = buildFramedPrompt({ contract: RESULT_BUILD_PROMPT_CONTRACT, material: fields }).packet;
    if (!pathRewriteBodyFits(pathRewriteBodyBytes(packet) + INVESTIGATION_REPORT_ROUND_TWO_ROOM_BYTES)) {
      log(RESULT_REBUILD_TOO_LARGE, { bodyBytes: pathRewriteBodyBytes(packet) });
      return null;
    }
    const question = input.input.question;
    const material: ResultMaterial = Object.freeze({
      ...materialOf(input.dossier, fields, extra, rebuildAmountSourcesOf(input.input, input.basis, input.earlier),
        replyLanguageCheckFor(question.line, question.language, RESULT_PROSE)),
      afterDig: Object.freeze({ buildsOn: input.earlier.builds_on })
    });
    const language = material.languageCheck;
    const reading = rememberingAcceptedReply((content, reply) => decide(content, reply, material.index, language).classification);
    const request = resultRequest({ runId: input.runId, providerRef: input.writer.providerRef, contract: RESULT_BUILD_PROMPT_CONTRACT, fields,
      callSiteKey: answerUpdateCallSiteKey("RESULT", 1), sharedFieldCount: material.sharedFieldCount, bound: INVESTIGATION_REPORT_POLICY.answerBound,
      randomBytes: closingRandomBytes(cryptoRandomBytes(32)), classifyContent: reading.classifyContent, subjectItemId: input.subjectItemId, lane: "story" });
    const answered = await input.send(input.writer, request);
    const decided = decide(answered.content, reading.acceptedAs(answered.content).reply, material.index, language);
    if (decided.value === null) {
      log(RESULT_REBUILD_FAILED, { reason: decided.classification.parseStatus });
      return null;
    }
    const parsed = DebateResultSchema.safeParse({
      parts: decided.value.parts, still_argued: decided.value.still_argued, not_argued: decided.value.not_argued, testing_changed: null,
      unargued_amount_lines: [], builds_on: await buildsOnOf(decided.value.rests_on, material, async () => null), harm: input.earlier.harm
    });
    if (!parsed.success) {
      log(RESULT_REBUILD_FAILED, { reason: "RESULT_INVALID" });
      return null;
    }
    if (!pathResultFitsRow(parsed.data)) {
      log(RESULT_REBUILD_TOO_LARGE, { parts: parsed.data.parts.length });
      return null;
    }
    log(RESULT_REBUILT, { parts: parsed.data.parts.length, buildsOn: parsed.data.builds_on?.length ?? null });
    return Object.freeze({ result: parsed.data, material, restsOn: Object.freeze([...decided.value.rests_on]) });
  } catch (error) {
    if (endsCopy(error)) throw error;
    log(RESULT_REBUILD_FAILED, { reason: error instanceof TypedDomainError ? error.code : "CALL_FAILED" });
    return null;
  }
}

/**
 * The result a main-answer version stores after a dig: `result` with the lines whose amounts nobody argued listed, last (decision 7, over
 * `amountSources`); null when its row would refuse it (`pathResultFitsRow`), so the version keeps none and the earlier result stays served.
 */
export function resultAfterDigStored(result: DebateResult, amountSources: readonly string[]): DebateResult | null {
  const stored: DebateResult = Object.freeze({ ...result, unargued_amount_lines: unarguedAmountLines(result, amountSources) });
  return pathResultFitsRow(stored) ? stored : null;
}
