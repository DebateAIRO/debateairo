import { randomBytes as cryptoRandomBytes } from "node:crypto";
import {
  DEBATE_RESULT_LIMITS, DebateResultSchema, DebateResultSourceSchema, WEB_CONTRACT_LIMITS, debateResultText, type DebateResult, type DebateResultSource
} from "@debateai/contract";
import {
  PostgresWebEvidenceRepository, WEB_EVIDENCE_CARRIERS, decryptLeasedContentForRun, prepareLeasedContentEncryptionForRun, withRunContentLease,
  type PathResultsStore, type Pool, type WebEvidenceRead
} from "@debateai/db";
import {
  QUESTION_LANGUAGE_FIELD, READER_FIELD, TypedDomainError, cutOnWholeCharacters, proseWordCount, replyLanguageCheckFor, withQuestionLanguageField,
  withReaderField, type CharactersPerWord
} from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, buildFramedPrompt, buildFramedRepairPrompt, decodeModelJson, decodedRepairsOf, parsedWithRepairs, rememberingAcceptedReply,
  schemaFailureLocator, type ContentClassification, type FramedMaterialField, type ModelReplyFacts, type PromptContract, type PromptPacket,
  type ProviderCallRequest, type ProviderCallResult, type ProviderGateway, type RejectedProviderContent, type SentPacketCount, type TokenCounter
} from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import {
  ANSWER_RESULT_FIELD, RESULT_BUILD_PROMPT_CONTRACT, answerUpdateCallSiteKey, RESULT_PROSE, RESULT_REPAIR_PROMPT_CONTRACT, RESULT_TEST_PROMPT_CONTRACT, ResultBuildReplySchema,
  ResultRepairReplySchema, ResultTestReplySchema, reportOrdinaryRefWordsOf, resultCallSiteKey, resultCallSiteRole, resultReplyIssues,
  type ReportIndex, type ResultBuildReply, type ResultRepairReply, type ResultTestReply, type StoryBackupCandidate, type StoryCheckerBackups,
  type StoryRoleMaker
} from "@debateai/story";
import { endsThisCopy } from "./engine-judging.js";
import { engineContractHash } from "./engine-contracts.js";
import { closingRandomBytes } from "./investigation-close.js";
import {
  INVESTIGATION_REPORT_ROUND_TWO_ROOM_BYTES, dossierFieldsWith, dossierRefsOf, investigationReportGuard, type Dossier, type DossierInput
} from "./investigation-dossier.js";
import { isMonthPausedStop } from "./month-pause.js";
import type { PathOutcomesJob } from "./path-outcomes.js";
import { pathRewriteBodyBytes, pathRewriteBodyFits, type PathRewritePoint, type PathRewriteQuestion } from "./path-rewrite-material.js";
import { pathsDossierInput, type PathsDossierPath } from "./paths-main-answer.js";
import { unarguedAmountLines } from "./result-amounts.js";
import { fitDossierToTokenLine } from "./token-line.js";
import { webDigPackBytes, webPackShown, type DebateWebPacks, type WebPack } from "./web-packs.js";

/**
 * Intent first, part 3a (plan decisions 1, 3 and 6): THE RESULT IS BUILT. When the person asked to be given a thing (a recipe, a plan, a
 * letter: a result debate, `resultDebateOf`), one AI writes it whole from what every path settled, after the paths' answers so far and
 * before the main answer: one call at `RESULT:BUILD`, the writer's seat (`seats.writer`), on the served lane (its money is the debate's
 * attempts, BODY, never walled: apps/runner/src/index.ts tests RESULT_CALL_SITE_PREFIX where it tests PATH_OUTCOME_CALL_SITE_PREFIX),
 * contract result.build.v1 (wording I), the report's answer bound, one fence seed (`closingRandomBytes`).
 *
 * THE MATERIAL is the main answer's own dossier (the same input, `pathsDossierInput`, and the same fit, `fitDossierToTokenLine`, with
 * room kept for what follows), then three fields of its own: `wanted` (what the person said the answer should give them, the brief),
 * `settled` (each path's A-ref with what it settled, a path that settled nothing left out) and, only when the debate kept pages, `pages`
 * (decision 6: each path's pack cut as a dig's picks are, `webPackShown(pack, webDigPackBytes(<packs>))`, every page a ref `W<n>`
 * numbered after the dossier's own source refs, with its title, site, date and its extracts, as JSON, so the gateway's passage swap keeps
 * the extracts' texts out of the call's record); then the reader and locked-language fields, last. Over the size line the material is
 * cut: each path's points to its six first (disputed first), then no points, then no pages; still over, no call is made
 * (PATHS_RESULT_TOO_LARGE) and there is no result.
 *
 * THE REPLY is read by code before anyone sees it (ResultBuildReplySchema, resultReplyIssues: every ref one the material gives, no ref in
 * a text the person reads, no process talk; then the question's language over RESULT_PROSE); a reply that fails is sent back with the
 * follow-up sentence its issue names, the gateway's repair. The result is its parts and its two lists; `builds_on` is null when no page
 * was given (own knowledge), else each page the reply rests on, named as the page names it (no repeats, at most twelve); `harm` is the
 * purpose lines'; `testing_changed` null and `unargued_amount_lines` empty (later steps fill them; the amounts' list is computed at the
 * store point, on the result as it is stored, from the material's `amountSources`: result-amounts.ts).
 *
 * Never throws for a provider, a refusal or a reply that does not parse: no result (null). A stop that ends this copy leaves as it
 * came (`endsCopy`). Logs codes, ids and counts only.
 */

/** The subject every result call names (its attempts' key): the same in every copy, so a resumed copy's replay book hands back its answer. */
export const PATHS_RESULT_SUBJECT = "paths-result";
export const PATHS_RESULT_TOO_LARGE = "PATHS_RESULT_TOO_LARGE" as const;
export const PATHS_RESULT_FAILED = "PATHS_RESULT_FAILED" as const;
/** A result row is there but does not read as a result: the run has none, and it is not built again (a recorded code). */
export const PATH_RESULT_UNREADABLE = "PATH_RESULT_UNREADABLE" as const;
/** Migration 0275's bound on the stored row's sealed value (`content_ciphertext`, at most 262144 bytes as text): the gap round's. */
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

/** Points a path keeps at the first cut (disputed first, the dossier's own rule). */
const RESULT_POINTS_FIRST_CUT = 6;

export type PathsResultInput = Readonly<{
  runId: string;
  question: PathRewriteQuestion;
  paths: readonly PathsDossierPath[];
  /** The receipt's answer words, as the main answer's dossier is built with. */
  answerWords: number;
  /** What the person said the answer should give them (`resultBriefOf` over the purpose lines). */
  brief: string;
  /** Whether the purpose lines say the thing asked for could cause harm (`purposeLinesHarm`). */
  harm: boolean;
  /** The debate's packs; null: it kept none, and the build reads no page. */
  packs: DebateWebPacks | null;
  /** A page's address from its sealed page row; null when the page has none or it cannot be read. */
  pageLinkOf: (pageId: string) => Promise<string | null>;
  seats: PathOutcomesJob["seats"];
  gateway: ProviderGateway;
  tokenCount: TokenCounter | undefined;
  log: (event: string, detail: Record<string, unknown>) => void;
  /** A stop that ends this copy (rethrown, never read as no result); absent: the engine's and the month wall's. */
  endsCopy?: (error: unknown) => boolean;
  /** Decision 7: each path's root statement, as the root argued it; a source of the amounts check only (the material does not carry it). */
  rootStatements?: readonly string[];
}>;

/**
 * Where a result call is asked and paid (Task 8): absent, the debate's own (`PATHS_RESULT_SUBJECT`, the served lane); after a dig, the
 * main-answer update's subject on the story lane, so the update's own send, replay book and money read it.
 */
export type ResultCallPlace = Readonly<{ subjectItemId?: string; lane?: "served" | "story" }>;

/** One ref the build may rest on that names a page: a page of a pack (by its id) or a source of the dossier (its link known). */
type ResultSourceRef = Readonly<{ title: string | null; site: string; link: string | null } & ({ pageId: string } | { pageId?: undefined })>;

export type ResultMaterial = Readonly<{
  fields: readonly FramedMaterialField[];
  index: ReportIndex;
  /** The dossier's fields lead the packet (the Anthropic wire's cache mark). */
  sharedFieldCount: number;
  /** Whether the build was given `pages`. */
  pages: boolean;
  /** Which cut the material is at: 0 none, 1 six points a path, 2 no points, 3 no pages. */
  cut: number;
  /** Every W-ref the material gives, to what it names. */
  sources: ReadonlyMap<string, ResultSourceRef>;
  /** Decision 7: the texts the amounts check looks a result's amounts up in (`amountSourcesOf`), whatever cut the material is at. */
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
const lower = (id: string): string => id.toLowerCase();

/** The points a cut keeps: disputed first, then in order, up to `cap`; written in their own order (the dossier's rule). */
function keptPoints(points: readonly PathRewritePoint[], cap: number): readonly PathRewritePoint[] {
  if (points.length <= cap) return points;
  const chosen = new Set([...points.filter((point) => point.disputed), ...points.filter((point) => !point.disputed)]
    .slice(0, cap).map((point) => lower(point.id)));
  return points.filter((point) => chosen.has(lower(point.id)));
}

/**
 * The pages field, the refs it gives (each page numbered from `firstRef`) and the extracts it holds; null when no path kept a pack. A
 * path the dossier gives no A-ref is left out (its pages too): the material never names a path by its internal id.
 */
function pagesOf(paths: readonly PathsDossierPath[], packs: DebateWebPacks, pathRefOf: ReadonlyMap<string, string>, firstRef: number)
  : Readonly<{ json: string; refs: ReadonlyMap<string, ResultSourceRef>; extracts: readonly string[] }> | null {
  const kept = paths.flatMap((path): Array<readonly [string, WebPack]> => {
    const pack = packs.packOf(path.pathId);
    const ref = pathRefOf.get(path.pathId);
    return pack === undefined || ref === undefined ? [] : [[ref, pack] as const];
  });
  if (kept.length === 0) return null;
  const each = webDigPackBytes(kept.length);
  const refOfPage = new Map<string, string>();
  const refs = new Map<string, ResultSourceRef>();
  const given: string[] = [];
  const entries = kept.map(([pathRef, pack]) => {
    const shown = webPackShown(pack, each);
    const pageIdOfRank = new Map(pack.pages.map((page) => [page.rank, page.pageId] as const));
    const pages = shown.pages.flatMap((page) => {
      const pageId = pageIdOfRank.get(page.page);
      if (pageId === undefined) return [];
      let ref = refOfPage.get(pageId);
      if (ref === undefined) {
        ref = `W${String(firstRef + refOfPage.size)}`;
        refOfPage.set(pageId, ref);
        refs.set(ref, Object.freeze({ pageId, title: page.title, site: page.site, link: null }));
      }
      const extracts = shown.extracts.filter((extract) => extract.page === page.page).map((extract) => extract.quote);
      given.push(...extracts);
      return [{ ref, title: page.title, site: page.site, date: page.date, ...(extracts.length === 0 ? {} : { extracts }) }];
    });
    return { path: pathRef, pages };
  });
  return Object.freeze({ json: JSON.stringify(entries), refs, extracts: Object.freeze(given) });
}

/**
 * Decision 7: what the amounts check looks the result's amounts up in, from the same values the material is built of: the question line
 * and the person's answers (place, time, purpose, the brief, their own words on a path), every path's settled, line and summary (a path
 * with no answer so far: its question, as the dossier names it), the root statements, every point, the points' quoted extracts and the
 * page extracts given to the build. Taken BEFORE the size cuts: whether anyone argued an amount does not depend on what fitted in the
 * packet, so a point or a page the cut left out still counts.
 */
function amountSourcesOf(input: Omit<PathsResultInput, "seats" | "gateway" | "pageLinkOf">): readonly string[] {
  const question = input.question;
  const said = (text: string | null | undefined): string[] => (text === null || text === undefined ? [] : [text]);
  const pathRefs = dossierRefsOf(pathsDossierInput({ runId: input.runId, question, paths: input.paths, answerWords: input.answerWords }), []).pathRef;
  const pages = input.packs === null ? null : pagesOf(input.paths, input.packs, pathRefs, 1);
  return Object.freeze([
    question.line, ...said(question.place), ...said(question.time), ...said(question.purpose), input.brief,
    ...input.paths.flatMap((path) => [
      ...path.ownWords, ...said(path.outcome?.settled), path.outcome?.text?.line ?? path.question, ...said(path.outcome?.text?.summary),
      ...path.points.map((entry) => entry.text), ...path.sources.map((source) => source.quote)
    ]),
    ...(input.rootStatements ?? []),
    ...(pages?.extracts ?? [])
  ]);
}

/**
 * The cuts in order: the paths' points (all, six, none), then whether the pages go. Today the dossier's own ladder trims points first, so
 * the cut to six points a path is a guard that current inputs do not reach.
 */
const CUTS: readonly Readonly<{ pointCap: number; pages: boolean }>[] = Object.freeze([
  { pointCap: Number.POSITIVE_INFINITY, pages: true }, { pointCap: RESULT_POINTS_FIRST_CUT, pages: true }, { pointCap: 0, pages: true },
  { pointCap: 0, pages: false }
]);

const fieldBytes = (fields: readonly FramedMaterialField[]): number =>
  fields.reduce((sum, entry) => sum + Buffer.byteLength(entry.name, "utf8") + Buffer.byteLength(JSON.stringify(entry.content), "utf8") + 256, 0);

/** The build's material, at the first cut whose packet fits the line with round two's room; null when none does. */
export async function pathsResultMaterial(input: Omit<PathsResultInput, "seats" | "gateway" | "pageLinkOf">)
  : Promise<ResultMaterial | null> {
  const amountSources = amountSourcesOf(input);
  for (let cut = 0; cut < CUTS.length; cut += 1) {
    const { pointCap, pages: withPages } = CUTS[cut]!;
    if (!withPages && input.packs === null) break;
    const paths = input.paths.map((path) => pointCap === Number.POSITIVE_INFINITY ? path
      : Object.freeze({ ...path, points: keptPoints(path.points, pointCap) }));
    const dossierInput: DossierInput = pathsDossierInput({ runId: input.runId, question: input.question, paths, answerWords: input.answerWords });
    const refs = dossierRefsOf(dossierInput, []);
    const settled = paths.flatMap((path) => {
      const ref = refs.pathRef.get(path.pathId);
      const said = path.outcome?.settled;
      return ref === undefined || said === undefined ? [] : [{ ref, settled: said }];
    });
    const pages = withPages && input.packs !== null ? pagesOf(paths, input.packs, refs.pathRef, refs.sources.length + 1) : null;
    const extra = [field("wanted", input.brief), field("settled", JSON.stringify(settled)), ...(pages === null ? [] : [field("pages", pages.json)])];
    // The extra fields are kept as room while the dossier is fitted, so the dossier never takes the line from them.
    const built = await fitDossierToTokenLine(dossierInput, input.tokenCount, input.log, fieldBytes(extra));
    if (built.kind === "TOO_LARGE") continue;
    const fields = dossierFieldsWith(dossierInput, built, extra);
    const packet = buildFramedPrompt({ contract: RESULT_BUILD_PROMPT_CONTRACT, material: fields }).packet;
    if (!pathRewriteBodyFits(pathRewriteBodyBytes(packet) + INVESTIGATION_REPORT_ROUND_TWO_ROOM_BYTES)) continue;
    return materialOf(built, fields, refs.sources.map((entry) => entry.source), pages?.refs ?? new Map(), extra, pages !== null, cut, amountSources,
      replyLanguageCheckFor(input.question.line, input.question.language, RESULT_PROSE));
  }
  return null;
}

function materialOf(built: Dossier, fields: readonly FramedMaterialField[], dossierSources: readonly Readonly<{ title: string | null; site: string;
  link: string | null }>[], pageRefs: ReadonlyMap<string, ResultSourceRef>, extra: readonly FramedMaterialField[], pages: boolean, cut: number,
  amountSources: readonly string[], languageCheck: ResultMaterial["languageCheck"]): ResultMaterial {
  const sources = new Map<string, ResultSourceRef>();
  dossierSources.forEach((source, at) => sources.set(`W${String(at + 1)}`, Object.freeze({ title: source.title, site: source.site, link: source.link })));
  for (const [ref, page] of pageRefs) sources.set(ref, page);
  const index = built.material.index;
  const ordinary = new Set([...(index.ordinaryRefWords ?? []), ...reportOrdinaryRefWordsOf(extra.map((entry) => entry.content))]);
  return Object.freeze({
    fields,
    index: Object.freeze({ ...index, refs: new Set([...index.refs, ...pageRefs.keys()]), ordinaryRefWords: ordinary }),
    sharedFieldCount: built.material.sharedFieldCount ?? fields.length,
    pages, cut, sources, amountSources, languageCheck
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

/** The one build request, framed under `randomBytes` (a fresh fence when the material holds the seeded one, as the report's calls). */
export function pathsResultRequest(input: Readonly<{ runId: string; providerRef: string; material: ResultMaterial;
  randomBytes: (size: number) => Buffer; classifyContent: (content: string, reply?: ModelReplyFacts) => ContentClassification }>): ProviderCallRequest {
  return resultRequest({ ...input, contract: RESULT_BUILD_PROMPT_CONTRACT, fields: input.material.fields, callSiteKey: resultCallSiteKey("BUILD"),
    sharedFieldCount: input.material.sharedFieldCount, bound: INVESTIGATION_REPORT_POLICY.answerBound });
}

/**
 * One result call's request (the build's, a tester's or a repair's): its contract over `fields`, at `callSiteKey`, by `providerRef`,
 * at `bound` (a writer's: the report's answer bound; a tester's: the first debate's checker bound).
 */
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

/** A source as the result names it, cut to the contract's sizes; null when it has no site. */
function resultSourceOf(source: Readonly<{ title: string | null; site: string; link: string | null }>): DebateResultSource | null {
  const title = source.title === null ? "" : cutOnWholeCharacters(source.title.trim(), WEB_CONTRACT_LIMITS.titleMaxChars).trim();
  const site = cutOnWholeCharacters(source.site.trim(), WEB_CONTRACT_LIMITS.siteMaxChars).trim();
  const link = source.link !== null && DebateResultSourceSchema.shape.link.safeParse(source.link).success ? source.link : null;
  const parsed = DebateResultSourceSchema.safeParse({ title: title === "" ? null : title, site, link });
  return parsed.success ? parsed.data : null;
}

/**
 * The pages the reply rests on, as the result names them, at most twelve; null when no page was given. Each page once: a pack's page
 * by its id; and one page named twice (a pack's page that is also a point's source, with and without its address, or the same
 * address) by its site and title, the entry that has an address kept, in the place the page was first named.
 */
async function buildsOnOf(restsOn: readonly string[], material: ResultMaterial, pageLinkOf: PathsResultInput["pageLinkOf"])
  : Promise<DebateResult["builds_on"]> {
  const before = material.afterDig;
  if (!material.pages && before === undefined) return null;
  // Decision 12: after a dig, the earlier result's pages first (each already as the result names it), then the new reply's.
  const named: DebateResultSource[] = [...(before?.buildsOn ?? [])];
  const pageIds = new Set<string>();
  for (const ref of new Set(restsOn)) {
    const source = material.sources.get(ref);
    if (source === undefined) continue;
    if (source.pageId !== undefined) {
      if (pageIds.has(source.pageId)) continue;
      pageIds.add(source.pageId);
    }
    const link = source.pageId === undefined ? source.link : await pageLinkOf(source.pageId);
    const entry = resultSourceOf({ title: source.title, site: source.site, link });
    if (entry === null) continue;
    const same = named.findIndex((kept) => kept.site === entry.site && kept.title === entry.title
      && (kept.link === entry.link || kept.link === null || entry.link === null));
    if (same >= 0) {
      if (named[same]!.link === null && entry.link !== null) named[same] = entry;
      continue;
    }
    if (named.length >= DEBATE_RESULT_LIMITS.buildsOnMax) break;
    named.push(entry);
  }
  // Own knowledge before and no page now: still own knowledge.
  if (before !== undefined && before.buildsOn === null && named.length === 0) return null;
  return named;
}

/** What the result's store needs: its one write and its three-way read. */
export type PathResultStorePort = Pick<PathResultsStore, "recordPathResult" | "readPathResultRow">;

/**
 * The end of the result's work: the result this copy built is stored once, and the run's result from here on is returned. The lines
 * whose amounts nobody argued are listed here, last, on the result as it is stored (decision 7), so a repair that replaced the built
 * result is checked as repaired. Nothing built: nothing written, no result. A result its row would refuse: not written, no result
 * (PATHS_RESULT_TOO_LARGE). Another copy stored first (ALREADY): ITS row is the run's result (none when it cannot be read). The debate
 * erased (RUN_ERASED): no result. A store error is not caught here: the caller's step decides (a stop leaves as it came).
 */
export async function storeBuiltPathResult(input: Readonly<{ runId: string; built: DebateResult | null; amountSources: readonly string[];
  store: PathResultStorePort; log: PathsResultInput["log"] }>): Promise<DebateResult | null> {
  if (input.built === null) return null;
  const stored: DebateResult = Object.freeze({ ...input.built, unargued_amount_lines: unarguedAmountLines(input.built, input.amountSources) });
  if (!pathResultFitsRow(stored)) {
    input.log(PATHS_RESULT_TOO_LARGE, { runId: input.runId, parts: stored.parts.length });
    return null;
  }
  const recorded = await input.store.recordPathResult({ runId: input.runId, result: stored });
  if (recorded === "RECORDED") return stored;
  input.log("PATHS_RESULT_NOT_RECORDED", { runId: input.runId, outcome: recorded });
  if (recorded === "RUN_ERASED") return null;
  const row = await input.store.readPathResultRow(input.runId);
  return row.kind === "RESULT" ? row.result : null;
}

/**
 * The result the paths settled, built by one call, with its material and the refs the reply rests on (`restsOn`, what a repair is shown
 * the result rested on); null when the material fits no cut, the call fails or the reply cannot be used.
 */
export async function runPathsResult(input: PathsResultInput)
  : Promise<Readonly<{ result: DebateResult; material: ResultMaterial; restsOn: readonly string[] }> | null> {
  const log: PathsResultInput["log"] = (event, detail) => {
    try {
      input.log(event, { runId: input.runId, ...detail });
    } catch {
      // A failing log sink never costs the run its result.
    }
  };
  const endsCopy = input.endsCopy ?? ((error: unknown) => endsThisCopy(error) || isMonthPausedStop(error));
  try {
    const material = await pathsResultMaterial({ ...input, log });
    if (material === null) {
      log(PATHS_RESULT_TOO_LARGE, { paths: input.paths.length });
      return null;
    }
    const language = material.languageCheck;
    const reading = rememberingAcceptedReply((content, reply) => decide(content, reply, material.index, language).classification);
    const request = pathsResultRequest({ runId: input.runId, providerRef: input.seats.writer.providerRef, material,
      randomBytes: closingRandomBytes(cryptoRandomBytes(32)), classifyContent: reading.classifyContent });
    const answered = await input.gateway.call(request);
    const decided = decide(answered.content, reading.acceptedAs(answered.content).reply, material.index, language);
    if (decided.value === null) {
      log(PATHS_RESULT_FAILED, { reason: decided.classification.parseStatus });
      return null;
    }
    const parsed = DebateResultSchema.safeParse({
      parts: decided.value.parts, still_argued: decided.value.still_argued, not_argued: decided.value.not_argued, testing_changed: null,
      unargued_amount_lines: [], builds_on: await buildsOnOf(decided.value.rests_on, material, input.pageLinkOf), harm: input.harm
    });
    if (!parsed.success) {
      log(PATHS_RESULT_FAILED, { reason: "RESULT_INVALID" });
      return null;
    }
    // A result its row would refuse once sealed is never handed on: no result, as when the material is too large.
    if (!pathResultFitsRow(parsed.data)) {
      log(PATHS_RESULT_TOO_LARGE, { parts: parsed.data.parts.length });
      return null;
    }
    log("PATHS_RESULT_BUILT", { parts: parsed.data.parts.length, pages: material.pages, cut: material.cut,
      buildsOn: parsed.data.builds_on?.length ?? null });
    return Object.freeze({ result: parsed.data, material, restsOn: Object.freeze([...decided.value.rests_on]) });
  } catch (error) {
    if (endsCopy(error)) throw error;
    log(PATHS_RESULT_FAILED, { reason: error instanceof TypedDomainError ? error.code : "CALL_FAILED" });
    return null;
  }
}

/* ----------------------------------------------------------------- Free's words, what testing changed, the repair (Task 5) */

/** Decision 8: the fewest words Free's main answer is asked for beside a result. */
export const RESULT_FREE_ANSWER_WORDS_FLOOR = 60 as const;

/**
 * Decision 8: on Free, the main answer beside a result is asked for the receipt's words less the result's own (the person reads both),
 * never fewer than RESULT_FREE_ANSWER_WORDS_FLOOR. A paid plan, or no result: the words as given.
 */
export function answerWordsWithResult(input: Readonly<{ free: boolean; answerWords: number; result: DebateResult | null;
  charactersPerWord?: CharactersPerWord }>): number {
  if (!input.free || input.result === null) return input.answerWords;
  const text = debateResultText(input.result);
  const words = input.charactersPerWord === undefined ? proseWordCount(text) : proseWordCount(text, input.charactersPerWord);
  return Math.max(RESULT_FREE_ANSWER_WORDS_FLOOR, input.answerWords - words);
}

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
  /** A page's address, as the build reads it (`PathsResultInput.pageLinkOf`). */
  pageLinkOf: PathsResultInput["pageLinkOf"];
  findings: readonly ResultFinding[];
  builder: StoryRoleMaker;
  log: PathsResultInput["log"];
  endsCopy?: (error: unknown) => boolean;
} & ResultCallPlace>): Promise<Readonly<{ result: DebateResult; restsOn: readonly string[] }> | null> {
  const log: PathsResultInput["log"] = (event, detail) => {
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
  log: PathsResultInput["log"];
  endsCopy?: (error: unknown) => boolean;
}>): Promise<Readonly<{ result: DebateResult; material: ResultMaterial; restsOn: readonly string[] }> | null> {
  const log: PathsResultInput["log"] = (event, detail) => {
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
      ...materialOf(input.dossier, fields, input.dossier.sources, new Map(), extra, false, 0, rebuildAmountSourcesOf(input.input, input.basis, input.earlier),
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

/* ----------------------------------------------------------------- the testers (Task 6) */

export const PATHS_RESULT_TESTED = "PATHS_RESULT_TESTED" as const;
export const PATHS_RESULT_TEST_FAILED = "PATHS_RESULT_TEST_FAILED" as const;

/** One tester's seat: tester `n` is asked at RESULT:TEST:<n>, whichever copy asks it. */
export type ResultTesterSeat<T extends StoryRoleMaker = StoryBackupCandidate> = Readonly<{ n: number; seat: T }>;

/**
 * Plan decision 3: who tests the result: at most `count` (the receipt's `end_game_attackers`) seats, each of a company other than the builder's
 * and than every seat before it (the checker's company may test). The builder's company is read as the backup writers' rule reads
 * companies (`makers` before the sit-out filter, then the candidates). Fix round 1 of Task 6's review: A TESTER'S CALL KEY IS ITS SEAT,
 * decided before any call. For n from 1 to `count`, seat n first keeps the AI an earlier copy's record holds at RESULT:TEST:<n>
 * (`recordedAt(n)`, the replay book's answered routes at that key) while it is still a candidate, not the builder and of a company still
 * free; the seats still empty are then filled in order with the next candidate (`backups.candidates`, which the runner orders
 * asked-first-then-cheapest) of a company not yet seated. So a recorded answer is always asked again at its own key and replayed, never
 * bought again at another seat's. Returned in seat order.
 */
export function resultTesterSeats(backups: StoryCheckerBackups, builderRef: string, count: number,
  recordedAt: (n: number) => readonly string[] = () => []): readonly ResultTesterSeat[] {
  const known = [...(backups.makers ?? []), ...backups.candidates];
  const builderMaker = known.find((entry) => entry.providerRef === builderRef)?.maker;
  const taken = new Set<string>(builderMaker === undefined ? [] : [builderMaker]);
  const free = (candidate: StoryBackupCandidate): boolean => candidate.providerRef !== builderRef && !taken.has(candidate.maker);
  const seats: (StoryBackupCandidate | null)[] = [];
  for (let n = 1; n <= count; n += 1) {
    const kept = recordedAt(n).map((ref) => backups.candidates.find((candidate) => candidate.providerRef === ref))
      .find((candidate): candidate is StoryBackupCandidate => candidate !== undefined && free(candidate)) ?? null;
    if (kept !== null) taken.add(kept.maker);
    seats.push(kept);
  }
  const rest = backups.candidates.filter((candidate) => !seats.includes(candidate));
  for (let at = 0; at < seats.length; at += 1) {
    if (seats[at] !== null) continue;
    const next = rest.find(free);
    if (next === undefined) continue;
    taken.add(next.maker);
    seats[at] = next;
  }
  return Object.freeze(seats.flatMap((seat, at) => (seat === null ? [] : [Object.freeze({ n: at + 1, seat })])));
}

/** A tester's reply as code reads it: its three texts, or no finding. */
function decideTest(content: string, reply: ModelReplyFacts | undefined): Decided<ResultTestReply> {
  const decoded = decodeModelJson(content, reply, { trailingObjectAccepted: (value) => ResultTestReplySchema.safeParse(value).success });
  if (!decoded.ok) return { classification: { parseStatus: "PARSE_FAILED", parseError: decoded.error }, value: null };
  const parsed = ResultTestReplySchema.safeParse(decoded.value);
  if (!parsed.success) return { classification: { parseStatus: "SCHEMA_FAILED", parseError: parsed.error.message }, value: null };
  return { classification: parsedWithRepairs(decodedRepairsOf(decoded)), value: parsed.data };
}

/**
 * Plan decision 3 and wording J: THE RESULT IS TESTED, on a paid plan, by AIs of other companies (`testers`, `resultTesterSeats`), all at
 * once (the debate's call lane admits them under its limits): the tester of seat n at RESULT:TEST:<n>, its seat's own n (EVALUATOR, the
 * served lane, the debate's attempts, never walled), contract result.test.v1, over the person's question, what they said the answer
 * should give them (`wanted`) and the result's text (`result`, `debateResultText`), then the reader and the locked language, at the first
 * debate's checker bound, each under its own fence. Each reply is read by code (ResultTestReplySchema; a reply that fails is sent back
 * with the gateway's repair). A tester that fails or is refused gives no finding. Returns the findings, in seat order. A stop that ends
 * this copy leaves as it came (`endsCopy`; absent: the engine's and the month wall's). Logs codes, ids and counts only.
 */
export async function testPathsResult(input: Readonly<{
  runId: string;
  question: PathRewriteQuestion;
  brief: string;
  result: DebateResult;
  testers: readonly ResultTesterSeat<StoryRoleMaker>[];
  send: (maker: StoryRoleMaker, request: ProviderCallRequest) => Promise<ProviderCallResult>;
  log: PathsResultInput["log"];
  endsCopy?: (error: unknown) => boolean;
}>): Promise<{ found: string; why: string; fix: string }[]> {
  const log: PathsResultInput["log"] = (event, detail) => {
    try {
      input.log(event, { runId: input.runId, ...detail });
    } catch {
      // A failing log sink never costs the run its result.
    }
  };
  const endsCopy = input.endsCopy ?? ((error: unknown) => endsThisCopy(error) || isMonthPausedStop(error));
  if (input.testers.length === 0) return [];
  const fields: readonly FramedMaterialField[] = Object.freeze(withQuestionLanguageField(withReaderField([
    field("question", input.question.line), field("wanted", input.brief), field(ANSWER_RESULT_FIELD, debateResultText(input.result))
  ], input.question.readingLevel), input.question.language));
  const seated = [...input.testers].sort((left, right) => left.n - right.n);
  const found = await Promise.all(seated.map(async ({ n, seat: tester }) => {
    const callSiteKey = resultCallSiteKey("TEST", n);
    try {
      const reading = rememberingAcceptedReply((content, reply) => decideTest(content, reply).classification);
      const request = resultRequest({ runId: input.runId, providerRef: tester.providerRef, contract: RESULT_TEST_PROMPT_CONTRACT, fields,
        sharedFieldCount: fields.length, bound: INVESTIGATION_REPORT_POLICY.firstDebateCheckerBound, callSiteKey,
        randomBytes: closingRandomBytes(cryptoRandomBytes(32)), classifyContent: reading.classifyContent });
      const answered = await input.send(tester, request);
      const decided = decideTest(answered.content, reading.acceptedAs(answered.content).reply);
      if (decided.value === null) {
        log(PATHS_RESULT_TEST_FAILED, { callSiteKey, reason: decided.classification.parseStatus });
        return null;
      }
      return Object.freeze({ found: decided.value.found, why: decided.value.why, fix: decided.value.fix });
    } catch (error) {
      if (endsCopy(error)) throw error;
      log(PATHS_RESULT_TEST_FAILED, { callSiteKey, reason: error instanceof TypedDomainError ? error.code : "CALL_FAILED" });
      return null;
    }
  }));
  const findings = found.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  log(PATHS_RESULT_TESTED, { testers: input.testers.length, findings: findings.length });
  return findings;
}

/**
 * A page's address as `pageLinkOf` reads it: the debate's web evidence read once, then the page's sealed row opened under the debate's
 * content lease (as investigation-close-sources.ts reads a source's link); null when the page is not there, has no address or cannot be
 * opened. `endsCopy`'s stops leave as they came.
 */
export function pageLinkReaderOf(pool: Pool, runId: string, endsCopy: (error: unknown) => boolean = endsThisCopy)
  : (pageId: string) => Promise<string | null> {
  let evidence: Promise<WebEvidenceRead | null> | null = null;
  return async (pageId) => {
    try {
      const read = await (evidence ??= new PostgresWebEvidenceRepository(pool).read(runId));
      const page = read?.pages.find((candidate) => candidate.page_id === pageId);
      if (page === undefined) return null;
      return await withRunContentLease(pool, [runId], async () => {
        const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
        try {
          const about = decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content, null);
          await cipher.assertLive();
          const url = typeof about === "object" && about !== null ? (about as Readonly<{ url?: unknown }>).url : undefined;
          return typeof url === "string" && url !== "" ? url : null;
        } finally {
          await cipher.close();
        }
      });
    } catch (error) {
      if (endsCopy(error)) throw error;
      return null;
    }
  };
}

