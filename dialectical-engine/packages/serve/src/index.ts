import { randomUUID } from "node:crypto";
// UNION of both lanes: S06 needs the served-root rule vocabularies and the
// retired-rule predicate; T6 needs PoolClient for its writer-resolved FK path.
import type { DebateShapeMark, EngineMark, ServedRootRule, ServedRootRuleHistory, WayOfKnowing } from "@debateai/kernel";
import { isRetiredServedRootRule, TypedDomainError, wellFormedText } from "@debateai/kernel";
import type { Pool, PoolClient } from "pg";
import {
  CONTENT_CIPHERTEXT_SENTINEL,
  CONTENT_JSON_SENTINEL,
  MAX_OWNER_PRIVATE_HISTORY_SCAN,
  allocateSequence,
  contentCipherFor,
  decryptContentForRun,
  decryptLeasedContentForRun,
  encryptAttestedContentForRun,
  encryptAttestedLeasedContentForRun,
  isRunContentLeaseHeld,
  normalizeRunOwnership,
  PATH_REWRITE_CARRIER,
  prepareLeasedContentEncryptionForRun,
  prepareLeasedContentEncryptionForRuns,
  PATH_SUGGESTIONS_CARRIER,
  PostgresDigModelRunnerRepository,
  PostgresPathSuggestionsRepository,
  PostgresDigPicksRunnerRepository,
  PostgresInvestigationReportRunnerRepository, PostgresInvestigationRunnerRepository,
  PostgresPublicTreeRepository,
  PostgresTreeUpdateRunnerRepository,
  PostgresWebEvidenceRepository,
  MAIN_ANSWER_UPDATE_CARRIER,
  PATH_UPDATE_CARRIER,
  PUBLIC_REPORT_CARRIER_MARK,
  RUN_PURPOSE_LINES_CARRIER,
  readMapRootsInForce,
  RunRepository,
  WEB_EVIDENCE_CARRIERS,
  WEB_SHOWN_QUOTE_CARRIER,
  PostgresPassageRetentionRepository,
  WEB_PLAN_CARRIER,
  withRunContentLease,
  type CryptoEnvelope,
  type DigPicksRead,
  type AnswerVersionKey,
  type MainAnswerUpdateRead,
  type PathLineEntry,
  type PathRewriteEntry,
  type PathRewritesRead,
  withWriteTransaction,
  type RunOwnershipInput
} from "@debateai/db";
import { AnswerIndexSchema, ConditionMarkSchema, StoryBodySchema, ExecutionLedgerDigestSchema, PurposeLinesSchema, RunFoundPageSchema, isDigPickPathRef, type RunFoundPage, type Answer, type AnswerIndex, type ConditionMark, type DigSuggestion, type Edge, type ExecutionLedgerDigest, type RunCalls, type Inspection, type InvestigationAccepted, type Node, type VerdictState, webRanOnFree } from "@debateai/contract";
import type { AnswerBranches, RunAnswerStep, RunPathProgress } from "@debateai/contract";
import {
  endGameMembersOf, postgresBranchReadPorts, postgresEndGameReadPorts, readArguedOf, postgresPathProgressReadPorts, readAnswerBranches,
  readAnswerStep as readAnswerStepOfRun, readRunPathProgress as readPathProgressOfRun,
  settledItemsNow, webPathRootsOfBranches
} from "./branches.js";
import { projectModelAssignment, type PinnedRoleAssignmentRow } from "./model-assignment.js";
import { judgesComparisonOf, judgesRecountApplies, servedPositionOf } from "./judges-comparison.js";
import type { EngineVerdictTrigger } from "./engine-verdict.js";
import { SynthesisCheckRepository, synthesisTextOf, verdictOfRecord } from "./synthesis-check.js";
import { PublicationReviewRepository, reviewStateOf } from "./publication-review.js";
import { digLeadSuggestions, digLeadsOfPack, digSuggestionsPending, pathSuggestionsFailed, pathSuggestionsOfSet, webWithDigSuggestions } from "./dig-suggestions.js";

/** 0141 read for one debate: each path's newest set of the AI's suggestions, and the paths whose newest set says the AI could not make any. */
type PathSuggestionSets = Readonly<{ sets: ReadonlyMap<string, readonly DigSuggestion[]>; failed: ReadonlySet<string> }>;
import {
  digPicksAtMapPaths, serveWebEvidence, webPathRootsOf, webPathsAtRoots, webPlanReasonOf, withWebSources, type ServedWeb
} from "./web-sources.js";
import {
  digSuggestionsOf, debateOpenNowOf,
  changedBelowPathsOf, digLevelsOf, digsBelowOf, latestWrittenReportOf, ownWordsOf, pathHistoryOf, restsOnOf, serveDig, serveMainAnswer, servedVersionKeyOf,
  newestSettlesOf, servePathRewrites, storedVersionTextOf, storyPathLinesOf, turnsOnTheLine, storyPathPointsOf, type DebatePoints, type PathTrustSources, type RewriteTurn,
  type StoryPathPoints
} from "./path-rewrites.js";
import { inPathOrder, pathNodePlacesOf } from "./path-order.js";
export { projectModelAssignment, type PinnedRoleAssignmentRow } from "./model-assignment.js";
export {
  judgesComparisonOf, judgesRecountApplies, recountJudgesVotes, rootIndexOfCallSite, servedPositionOf, type ComparisonVote,
  type JudgesRecount, type JudgesRecountPosition, type RootCallSite
} from "./judges-comparison.js"; // pre-flight PF-R2b4.4; R2 B11: the practice report recounts through the same helper
import { structureRepairAnsweredSql } from "@debateai/ledger";
import { LivenessRepository } from "@debateai/liveness";
/** The report's PDF works a point's trust word out on the runner, from the same staleness reading the answer serves (decision 27). */
export { LivenessRepository } from "@debateai/liveness";
import {
  MemoryRepository,
  canonicalizeQuestionText,
  type MemoryDisclosure,
  type MemoryPullPolicy
} from "@debateai/memory";
import {
  DIGEST_CANNOT_EXIST_MARK,
  PROTECTED_CORE_GUARD_RETIRED_MARK,
  DIGEST_COMPRESSED_MARK,
  SYNTHESIS_OBJECTION_STANDING_MARK,
  buildSynthesisDigest,
  runSynthesisLoop,
  acceptedSynthesisCallSiteKeys,
  type DigestSourceNode,
  type SynthesisCodeLabel,
  type SynthesisDigest,
  type SynthesisLoopRound,
  type SynthesisLoopControls,
  type SynthesisLoopOutcome,
  type EvaluatorRequest,
  type EvaluatedCandidate,
  type EvaluatorVerdict,
  type SynthesizedCandidate,
  type SynthesizerRequest
} from "./synthesis.js";

// T9's digest, roles and loop live in `./synthesis.ts`; the package publishes a
// single entry point, so they are re-exported here.
export * from "./synthesis.js";
export * from "./engine-verdict.js";
export * from "./synthesis-check.js";
export * from "./publication-review.js";
// Plan 2026-10-30 W3-3: the web step's stored rows as the answer's sources and web status.
export * from "./web-sources.js";
export * from "./dig-suggestions.js";
// The end game, stage 2: the place of an open point of a public page that belongs to no path, by its own words.
export * from "./open-point-place.js";
// Dig-model revision W4-5: each path's rewrites by digs, and a dig's own `dig`, as the answer serves them.
export * from "./path-rewrites.js";
// The author's own page once it holds a private dig: the rule, shared with the runner, and its reader.
export * from "./own-page.js";
export * from "./own-page-reader.js";
import {
  authorsListOf, isOnOwnPage, isPaidByAuthor, isUncheckedLevel, isVersionOnOwnPage, mayHoldUnshown, ownVersionsResting, pathTextsRestingOnUnshown, standsAsOwn, unshownReadBy, type OwnPageReadText,
  type UnshownRead
} from "./own-page.js";
import { PostgresOwnPageReader, climbedTextKey, type OwnPageRead } from "./own-page-reader.js";
// How many AI calls a debate's paths made, and what for (counts only).
export * from "./run-calls.js";
export * from "./run-call-rows.js";
export * from "./run-totals.js";
import { readRunCalls } from "./run-calls.js";
import { readOwnRunListFacts, readRunTotals, type OwnRunListFacts } from "./run-totals.js";
// V4 start step, Task 57: a path debate's paths and each path's progress, read from the stored paths, roots, outcomes and marks.
export * from "./branches.js";

/**
 * T6 r4 / codex r2 B1 — the value `ledger.node_review.outcome` can hold.
 *
 * SOURCE OF TRUTH: the ledger's own CHECK,
 * `migrations/0019_xrev01_node_review.sql:8`, which admits
 * `agree | dispute | cannot-assess` and which no round of T6 has changed.
 * `agree` and `dispute` are ordinary, LIVE states of a normally judged node.
 *
 * Named and exported so the invariant has somewhere to be asserted, because
 * this column and `serve.condition_mark.review_outcome` are HOMONYMS: they
 * share the words "review" and "outcome" and mean different things. The
 * condition-mark column holds the single outcome that can be a REASON A NODE
 * IS UNJUDGED, and J14's addendum narrowed it to `cannot-assess`. This one
 * holds what a reviewer actually said. r3 retyped this column as if it were
 * that one — the trap the do-not-tidy guard exists for — so the two now differ
 * by name and not only by literal, and `tests/unit/t06-review-teeth.test.ts`
 * pins that exactly one narrowed review-outcome read exists in this file.
 */
export type StoredNodeReviewOutcome = "agree" | "dispute" | "cannot-assess";

export interface ServeNode {
  readonly nodeId: string;
  readonly text: string;
  wayOfKnowing: WayOfKnowing;
  readonly provenanceRef: string;
  locator: string | null;
  restatementStatus: "PASS" | "FAIL" | "NOT_SAMPLED";
  readonly loadBearing: boolean;
}

export interface FactBundle {
  readonly facts: readonly string[];
  readonly residualObjections: readonly string[];
  readonly badges: readonly string[];
  readonly conditionMarks: readonly string[];
  readonly reversalPoint: string;
  readonly buildsOnPrevious: {
    readonly value: boolean;
    readonly answerRef: string | null;
  };
  readonly memoryDisclosure: MemoryDisclosure | null;
}

export function buildFactBundle(input: FactBundle): FactBundle {
  if (input.reversalPoint.trim().length === 0) {
    throw new TypedDomainError("HONESTY_FIELD_MISSING", "A reversal-point projection is required");
  }
  return Object.freeze({
    facts: Object.freeze([...input.facts]),
    residualObjections: Object.freeze([...input.residualObjections]),
    badges: Object.freeze([...input.badges]),
    conditionMarks: Object.freeze([...input.conditionMarks]),
    reversalPoint: input.reversalPoint,
    buildsOnPrevious: Object.freeze({ ...input.buildsOnPrevious }),
    memoryDisclosure: input.memoryDisclosure
  });
}

export interface ComposedSegment {
  readonly segmentId: string;
  readonly text: string;
  readonly loadBearing: boolean;
  readonly assertedNodeRefs: readonly string[];
  readonly servedNumberRefs: readonly string[];
}

export interface CompositionBudgetResolution {
  readonly tier: "low" | "medium" | "high";
  readonly bound: number;
  readonly registerRowKey: string;
  readonly registerVersion: number;
  readonly sourceRef: string;
}

export interface ServeGateInput {
  readonly nodes: readonly ServeNode[];
  factBundle: FactBundle;
  /**
   * T9 retired `maxRecompose` from this input. DR-049's `max_recompose = 2`
   * bounded COMPOSITION RETRIES, and composition retries are gone: the loop's
   * bound is `synthesisRoleControls.evaluatorLoopMaxRounds`, a sealed T16 row
   * (goal 39-40 — no code constant may stand in for a register value). The
   * runner setting itself is untouched; T17's envelope formula still reads it.
   */
  readonly compositionBudget: CompositionBudgetResolution;
  readonly candidateConfidenceBand: string;
  /**
   * T9 — every materialized node, for the digest. Membership here is
   * membership in the digest: the byte budget shortens summaries, never this
   * list. The served root must be a member.
   */
  readonly digestNodes: readonly DigestSourceNode[];
  readonly servedRootNodeId: string;
  /** T10/T11's numbers, computed BEFORE synthesis and handed to both roles. */
  readonly codeLabel: SynthesisCodeLabel;
  /** T16's sealed synthesis-role rows. Never a code constant (J8). */
  readonly synthesisRoleControls: SynthesisLoopControls;
}

export interface ConformanceJudgement {
  readonly segmentId: string;
  readonly state: "JUDGED" | "SAMPLED_PASSED" | "NOT_SAMPLED";
  readonly conforms: boolean;
}

/**
 * M8 (controller ruling, P2a final review), widened by LG-C (R1c part 2) and the engine redesign (R1d, pre-flight
 * PF-D2.3): the answer read's `cost_envelope.basis` without the receipt's private members. Least disclosure: `shape`
 * names the asker's plan and the plan's sizes and thresholds, `length` the plan and its word targets, and `engine` engine
 * 2's scoring terms, caps, label thresholds and judge counts; nothing public needs them, and engine internals never
 * reach user-facing output.
 *
 * Side-by-side spec §5 (plan C15): an ALLOW-list, because two releases read one database and a receipt minted by a newer
 * release can carry a member this code has never heard of. Only the public members of `costEnvelopeBasisSchema`
 * (packages/budget) are shown, each as stored and in the stored order; any other member, known private (`shape`,
 * `length`, `engine`) or unknown, is dropped. A basis whose members are all public is returned as the same object, so
 * today's answer body is byte for byte what it was.
 */
export const PUBLIC_COST_ENVELOPE_BASIS_MEMBERS: readonly string[] = Object.freeze([
  "kind", "max_model_attempts", "panel_size", "depth", "per_site_attempts", "call_sites", "serve_leg",
  "serve_reserve_attempts", "hold_cap", "final_retry_attempts", "formula_version", "bounds_source_ref"
]);
const PUBLIC_BASIS_MEMBER_SET: ReadonlySet<string> = new Set(PUBLIC_COST_ENVELOPE_BASIS_MEMBERS);

export function publicCostEnvelopeBasis(basis: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  if (Object.keys(basis).every((member) => PUBLIC_BASIS_MEMBER_SET.has(member))) return basis;
  return Object.fromEntries(Object.entries(basis).filter(([member]) => PUBLIC_BASIS_MEMBER_SET.has(member)));
}

export function deriveConformanceOutcome(
  coverageMode: "EXHAUSTIVE" | "SAMPLED" | "NOT_RUN",
  judgements: readonly Pick<ConformanceJudgement, "conforms">[]
): "PASS" | "FAIL" | "NOT_RUN" {
  if (coverageMode === "NOT_RUN") return "NOT_RUN";
  return judgements.every((judgement) => judgement.conforms) ? "PASS" : "FAIL";
}

export function projectConditionMarksByNode(
  nodeIds: readonly string[],
  links: readonly { readonly nodeId: string; readonly mark: string }[]
): ReadonlyMap<string, readonly ConditionMark[]> {
  const current = new Set(nodeIds);
  const projected = new Map<string, ConditionMark[]>(nodeIds.map((nodeId) => [nodeId, []]));
  for (const link of links) {
    if (!current.has(link.nodeId) || link.mark.trim().length === 0) continue;
    const marks = projected.get(link.nodeId)!;
    const mark = ConditionMarkSchema.parse(link.mark);
    if (!marks.includes(mark)) marks.push(mark);
  }
  return projected;
}

export function projectNodeMakerLineage(recorded: {
  readonly maker: string | null;
  readonly model_id: string | null;
  readonly model_version: string | null;
  readonly provider: string | null;
  readonly provider_ref: string | null;
}): Node["maker_lineage"] {
  if (
    recorded.maker === null ||
    recorded.model_id === null ||
    recorded.provider === null ||
    recorded.provider_ref === null
  ) return null;
  return {
    maker: recorded.maker,
    model_id: recorded.model_id,
    transport: recorded.provider,
    provider_ref: recorded.provider_ref
  };
}

export function projectServeEdge(row: {
  readonly edgeId: string;
  readonly sourceNodeId: string;
  readonly sourceChildKind: string | null;
  readonly targetKind: "NODE" | "EDGE";
  readonly targetRef: string;
  readonly polarity: "support" | "attack";
  readonly strength: number | null;
  readonly magnitudeStatus: "MEASURED" | "UNKNOWN";
  readonly strengthSource: string;
  readonly provenanceRef: string;
}): Edge {
  const relation = row.sourceChildKind === "shared-crux sub-claim"
    ? "shared-crux"
    : row.targetKind === "EDGE" ? "defeat" : row.polarity;
  if (row.magnitudeStatus === "MEASURED" && row.strength === null) {
    throw new TypedDomainError("EDGE_MEASURED_MAGNITUDE_MISSING", row.edgeId);
  }
  return {
    edge_id: row.edgeId,
    from_node_ref: row.sourceNodeId,
    target_kind: row.targetKind,
    target_ref: row.targetRef,
    relation,
    strength: row.magnitudeStatus === "UNKNOWN"
      ? { status: "UNKNOWN", reason: "NO_JUDGEMENT_OR_MAGNITUDE" }
      : {
          status: "PRESENT",
          number: {
            value: row.strength!,
            kind: "edge-strength",
            source: row.strengthSource,
            producer: "graph",
            provenance_ref: row.provenanceRef,
            replay_handle: row.provenanceRef
          }
        },
    provenance_ref: row.provenanceRef,
    placeholder: row.magnitudeStatus === "UNKNOWN"
  };
}

export interface BandCeiling {
  readonly label: string;
  readonly basis: Readonly<Record<WayOfKnowing, number>>;
  readonly registerRowKey: string;
  readonly registerVersion: number;
  readonly sourceRef: string;
  readonly liftPath: string;
}

export interface BandCeilingDecision {
  readonly kind: "CAPPED" | "NOT_CAPPED";
  readonly confidenceBand: string;
  readonly ceiling: BandCeiling;
}

export interface BandCeilingRegisterRow {
  readonly rowKey: string;
  readonly registerVersion: number;
  readonly sourceRef: string;
  readonly value: {
    readonly bandOrder: readonly string[];
    readonly ceilingLabels: readonly string[];
    readonly defaultCeiling: {
      readonly label: string;
      readonly ceilingBand: string;
      readonly liftPath: string;
    };
    readonly cuts: readonly {
      readonly minimumShares: Partial<Readonly<Record<WayOfKnowing, number>>>;
      readonly label: string;
      readonly ceilingBand: string;
      readonly liftPath: string;
    }[];
    /**
     * F-T9B-3: the entry describing NO VERIFIED EVIDENCE. Its trigger is the
     * empty basis itself, which is why it sits beside `cuts` instead of in it:
     * every `cuts` entry is selected by a SHARE threshold, and on an empty basis
     * no share exists to threshold.
     *
     * REQUIRED (codex r2, closing F-SEALEDROWS-D). It was optional for one
     * round, justified by a read-only fixture that could not be updated — which
     * was a fact about a contract, not about what a sealed row means. It was
     * then briefly a required STRUCTURAL SUBTYPE used by the two deployment
     * readers, which codex correctly judged not to be versioning: with no
     * discriminator and no historical adapter, the base type could still
     * describe an incomplete row, and the live runner and `deriveBandCeiling`
     * both still accepted it. A row that cannot describe its own floor is now
     * unconstructible, so the refusal happens at the compiler, at the strict
     * schemas on read, AND at derivation. Tests that need an incomplete row
     * build one through `unknown`, which is the only caller that shape can now
     * come from.
     */
    readonly emptyBasisFloor: {
      readonly label: string;
      readonly ceilingBand: string;
      readonly liftPath: string;
    };
  };
}


const WAYS_OF_KNOWING = ["LOOKED_UP", "RAN", "REASONING"] as const;

function requiredText(value: string, code: string): string {
  if (value.trim().length === 0) throw new TypedDomainError(code, "A register-supplied label or reference is blank");
  return value;
}

export function deriveBandCeiling(input: {
  readonly candidateConfidenceBand: string;
  readonly basis: Readonly<Record<WayOfKnowing, number>>;
  readonly row: BandCeilingRegisterRow;
}): BandCeilingDecision {
  const bandOrder = input.row.value.bandOrder.map((band) => requiredText(band, "BAND_LABEL_INVALID"));
  const labels = input.row.value.ceilingLabels.map((label) => requiredText(label, "BAND_CEILING_LABEL_INVALID"));
  if (bandOrder.length === 0 || new Set(bandOrder).size !== bandOrder.length) {
    throw new TypedDomainError("BAND_ORDER_INVALID", "The ordered band vocabulary must be nonempty and unique");
  }
  if (labels.length === 0 || new Set(labels).size !== labels.length) {
    throw new TypedDomainError("BAND_CEILING_LABELS_INVALID", "The ceiling-label vocabulary must be nonempty and unique");
  }
  const candidateIndex = bandOrder.indexOf(input.candidateConfidenceBand);
  if (candidateIndex < 0) throw new TypedDomainError("BAND_LABEL_UNKNOWN", input.candidateConfidenceBand);
  const total = WAYS_OF_KNOWING.reduce((sum, way) => {
    const count = input.basis[way];
    if (!Number.isInteger(count) || count < 0) throw new TypedDomainError("BAND_CEILING_BASIS_INVALID", way);
    return sum + count;
  }, 0);
  if (total === 0) {
    /**
     * NO VERIFIED EVIDENCE -> THE ROW'S FLOOR BAND (V ruling 2026-09-03).
     *
     * Reached when the served statement's cited set is empty because the
     * evaluator's citation-tracing criterion failed. V ruled a consumer must see
     * a VALUE rather than an absence: the floor is the band you are entitled to
     * on no verified evidence.
     *
     * THE RECORD MUST NAME THE DECISION THAT PRODUCED THE BAND (codex r3). A
     * first pass took the band from `bandOrder[0]` but copied `defaultCeiling`'s
     * label and lift path, which on the shipped row describe a DIFFERENT
     * decision — `DEFAULT_CEILING`, band `FULL`, lift `retain-band` — so a
     * floored answer carried a record claiming its band had been retained. It
     * had not: it went from the candidate down to the floor.
     *
     * So the entry is SELECTED from the row by the band it actually names, cuts
     * first and `defaultCeiling` last, and the record is built from THAT entry.
     * ROW MEMBERSHIP IS ENFORCED ON THIS ROUTE, both halves. The label is
     * checked against `ceilingLabels` explicitly, as the ordinary derivation
     * does; skipping it here alone would accept an inconsistent sealed row that
     * every other route rejects, since the deployment schema checks only that
     * these strings are non-empty. The band half needs no separate check and
     * deliberately has none: the entry is SELECTED by `ceilingBand === bandOrder[0]`,
     * so its membership in `bandOrder` is a property of how it was found. An
     * `includes` call after that could never fail, and a check that cannot fail
     * for the reason it exists is not a check (D56).
     *
     * FAILS CLOSED. A row with no entry naming its own floor band cannot
     * describe this decision, and this refuses rather than inventing a label.
     *
     * F-T9B-3 IS NOW CLOSED, and this is what changed. The entry is no longer
     * SELECTED by scanning `cuts` then `defaultCeiling` for one whose band
     * happens to equal the floor. On the shipped row the only such entry was
     * `REASONING_CEILING`, whose band and lift path were both right for this
     * case but whose NAME describes a REASONING-SHARE trigger that CANNOT have
     * fired here — the basis is empty, so no share of anything reached the
     * sealed minimum. (The threshold itself is deliberately not quoted here:
     * the T16 grep-proof treats a sealed value on this surface as a hardcode
     * even inside a comment, and it is right to — a number repeated in prose
     * goes stale exactly as silently as one repeated in code.) The record named
     * a cause that did not occur. Because every entry carries ONE label serving
     * as both trigger and outcome, no selection over the existing entries could
     * be truthful, so the row now carries `emptyBasisFloor`, an entry whose
     * TRIGGER IS THE EMPTY BASIS ITSELF.
     *
     * BOTH HALVES OF THE ROW ARE STILL VALIDATED, and the band half is now a
     * REAL check rather than one that cannot fail. Previously the entry was
     * found BY `ceilingBand === bandOrder[0]`, so re-checking it afterwards
     * could never fail and was correctly omitted (D56). The entry is now named
     * rather than found, so nothing guarantees its band — and a sealed row
     * whose empty-basis entry points somewhere other than the floor is exactly
     * the inconsistency `devRunnerPolicySchema` cannot catch, since it checks
     * only that these strings are non-empty. So it is checked here.
     *
     * STILL FAILS CLOSED. A row that describes no floor cannot describe this
     * decision, and this refuses rather than inventing a label.
     */
    const floorBand = bandOrder[0]!;
    const floorEntry = input.row.value.emptyBasisFloor;
    if (floorEntry === undefined) {
      throw new TypedDomainError(
        "BAND_CEILING_FLOOR_UNDESCRIBED",
        `The row carries no empty-basis floor entry, so a basis of no verified evidence cannot be described`
      );
    }
    if (floorEntry.ceilingBand !== floorBand) {
      throw new TypedDomainError(
        "BAND_CEILING_FLOOR_BAND_INVALID",
        `The empty-basis entry names ${floorEntry.ceilingBand}, which is not the floor band ${floorBand}`
      );
    }
    const floorLabel = requiredText(floorEntry.label, "BAND_CEILING_LABEL_INVALID");
    if (!labels.includes(floorLabel)) throw new TypedDomainError("BAND_CEILING_LABEL_UNKNOWN", floorLabel);
    return Object.freeze({
      // Follows validateBandCeilingDecision's invariant rather than asserting a
      // kind: a candidate already at the floor is NOT_CAPPED and stays there.
      kind: floorBand === input.candidateConfidenceBand ? "NOT_CAPPED" as const : "CAPPED" as const,
      confidenceBand: floorBand,
      ceiling: Object.freeze({
        label: floorLabel,
        basis: input.basis,
        registerRowKey: input.row.rowKey,
        registerVersion: input.row.registerVersion,
        sourceRef: input.row.sourceRef,
        liftPath: requiredText(floorEntry.liftPath, "BAND_CEILING_LIFT_PATH_INVALID")
      })
    });
  }

  const selected = input.row.value.cuts.find((cut) => {
    const entries = Object.entries(cut.minimumShares) as Array<[WayOfKnowing, number]>;
    if (entries.length === 0) throw new TypedDomainError("BAND_CEILING_CUT_EMPTY", cut.label);
    return entries.every(([way, minimum]) => {
      if (!WAYS_OF_KNOWING.includes(way) || !Number.isFinite(minimum) || minimum < 0 || minimum > 1) {
        throw new TypedDomainError("BAND_CEILING_CUT_INVALID", `${cut.label}:${way}`);
      }
      return input.basis[way] / total >= minimum;
    });
  }) ?? input.row.value.defaultCeiling;
  if (!labels.includes(selected.label)) throw new TypedDomainError("BAND_CEILING_LABEL_UNKNOWN", selected.label);
  const ceilingIndex = bandOrder.indexOf(selected.ceilingBand);
  if (ceilingIndex < 0) throw new TypedDomainError("BAND_CEILING_BAND_UNKNOWN", selected.ceilingBand);
  const capped = candidateIndex > ceilingIndex;
  return {
    kind: capped ? "CAPPED" : "NOT_CAPPED",
    confidenceBand: capped ? selected.ceilingBand : input.candidateConfidenceBand,
    ceiling: {
      label: selected.label,
      basis: input.basis,
      registerRowKey: requiredText(input.row.rowKey, "BAND_CEILING_ROW_INVALID"),
      registerVersion: input.row.registerVersion,
      sourceRef: requiredText(input.row.sourceRef, "BAND_CEILING_SOURCE_INVALID"),
      liftPath: requiredText(selected.liftPath, "BAND_CEILING_LIFT_PATH_INVALID")
    }
  };
}

function validateBandCeilingDecision(
  decision: BandCeilingDecision,
  candidateConfidenceBand: string,
  basis: Readonly<Record<WayOfKnowing, number>>
): void {
  requiredText(decision.confidenceBand, "BAND_LABEL_INVALID");
  requiredText(decision.ceiling.label, "BAND_CEILING_LABEL_INVALID");
  requiredText(decision.ceiling.registerRowKey, "BAND_CEILING_ROW_INVALID");
  requiredText(decision.ceiling.sourceRef, "BAND_CEILING_SOURCE_INVALID");
  requiredText(decision.ceiling.liftPath, "BAND_CEILING_LIFT_PATH_INVALID");
  if (!Number.isInteger(decision.ceiling.registerVersion) || decision.ceiling.registerVersion < 1) {
    throw new TypedDomainError("BAND_CEILING_VERSION_INVALID", String(decision.ceiling.registerVersion));
  }
  if (WAYS_OF_KNOWING.some((way) => decision.ceiling.basis[way] !== basis[way])) {
    throw new TypedDomainError("BAND_CEILING_BASIS_MISMATCH", "The decision must print the derived load-bearing basis");
  }
  if ((decision.kind === "CAPPED") === (decision.confidenceBand === candidateConfidenceBand)) {
    throw new TypedDomainError("BAND_CEILING_DECISION_INVALID", decision.kind);
  }
}

export interface ServeGateDependencies {
  /**
   * T9: the SYNTHESIZER role call. It receives the recorded request — digest,
   * code label/numbers and, on a retry, the prior objection verbatim — and
   * returns the candidate as composed segments. It replaces `compose`, whose
   * fact-bundle argument carried no digest and could not distinguish a retry.
   */
  readonly synthesize: (
    request: SynthesizerRequest
  ) => Promise<SynthesizedCandidate<readonly ComposedSegment[]>>;
  /**
   * T9: the EVALUATOR role call. It replaces BOTH retired provider limbs —
   * per-segment conformance and post-compose R9 — because both are now
   * evaluator objection criteria rather than terminals.
   */
  readonly evaluate: (request: EvaluatorRequest) => Promise<EvaluatedCandidate>;
  readonly applyBandCeiling: (input: {
    readonly basis: Readonly<Record<WayOfKnowing, number>>;
    readonly candidateConfidenceBand: string;
  }) => BandCeilingDecision;
}

/**
 * T9 — the gate-trace vocabulary a FRESH serve may write.
 *
 * The five former COMPONENTS_ONLY quality gates are gone: R9 (pre- and
 * post-compose), residual-objections-empty, the composition byte budget, the
 * conformance limb and the Q51 locator block. Their tokens survive only in
 * `RETIRED_GATE_TRACE` below, which is a READ vocabulary — the same shape J17
 * ruled lawful for `served_root_rule`: the kernel declares the history, the
 * reader accepts it, and no fresh selection may write it. `runServeGateChain`
 * builds a `LiveGateTrace[]`, so the compiler is what enforces that.
 */
export type LiveGateTrace =
  | "DIGEST_BUILT"
  | "DIGEST_COMPRESSED"
  | "DIGEST_CANNOT_EXIST"
  | "SYNTHESIS_LOOP_SATISFIED"
  | "SYNTHESIS_LOOP_EXHAUSTED"
  | "SYNTHESIS_OBJECTION_STANDING"
  | "COMPOSED"
  | "RECOMPOSED_ONCE"
  | "GATE4_Q51_PASS"
  | "GATE4_Q51_DOWNGRADE"
  | "BAND_CEILING_PASS"
  | "BAND_CEILING_CAPPED"
  | "ENVELOPE_ENRICHMENT_SKIPPED"
  | "PROTECTED_CORE_REFUSED_SKIP"
  | "PROTECTED_CORE_GUARD_RETIRED"
  | "ENVELOPE_EXHAUSTED"
  | "COMPONENTS_ONLY_ENVELOPE"
  | "COMPONENTS_ONLY_DIGEST"
  | "COMPONENTS_ONLY_DEFECT"
  | "SERVE";

/**
 * Retired by T9 (goal 248-266). Readable — sealed answers from before the
 * synthesis chain carry these in `serve-gate:` reason refs — never writable.
 */
export const RETIRED_GATE_TRACE = Object.freeze([
  "GATE1_R9_PASS",
  "GATE1_R9_BLOCK",
  "GATE2_Q53_PASS_VACUOUS",
  "GATE2_Q53_BLOCK",
  "COMPOSITION_BUDGET_PASS",
  "COMPOSITION_BUDGET_EXCEEDED",
  "GATE3_CONFORMANCE_PASS_EXHAUSTIVE",
  "GATE3_CONFORMANCE_PASS_SAMPLED",
  "GATE3_CONFORMANCE_FAIL",
  "GATE4_Q51_LOCATOR_BLOCK",
  "POST_COMPOSE_R9_PASS",
  "POST_COMPOSE_R9_FAIL"
] as const);
export type RetiredGateTrace = typeof RETIRED_GATE_TRACE[number];

/** True for a token a fresh serve may READ but never WRITE. */
export function isRetiredGateTrace(value: string): value is RetiredGateTrace {
  return (RETIRED_GATE_TRACE as readonly string[]).includes(value);
}

/** The READ union: live tokens plus the retired history. */
export type GateTrace = LiveGateTrace | RetiredGateTrace;

/**
 * T9 — the ONLY reasons a COMPONENTS_ONLY terminal may exist (goal 263-266).
 * Every entry names its terminal, its trace token and its condition mark, so
 * "terminal + mark named per path" is a table a stranger can read, not a claim.
 */
export const SERVE_CRASH_CLASSES = Object.freeze({
  TRANSPORT_DEATH: Object.freeze({
    terminal: "COMPONENTS_ONLY" as const,
    gateTrace: "COMPONENTS_ONLY_DEFECT" as const,
    conditionMark: "DEFECT" as const
  }),
  NO_ARTIFACT: Object.freeze({
    terminal: "COMPONENTS_ONLY" as const,
    gateTrace: "COMPONENTS_ONLY_DEFECT" as const,
    conditionMark: "DEFECT" as const
  }),
  DIGEST_CANNOT_EXIST: Object.freeze({
    terminal: "COMPONENTS_ONLY" as const,
    gateTrace: "COMPONENTS_ONLY_DIGEST" as const,
    conditionMark: DIGEST_CANNOT_EXIST_MARK
  }),
  ENVELOPE_EXHAUSTED: Object.freeze({
    terminal: "COMPONENTS_ONLY" as const,
    gateTrace: "COMPONENTS_ONLY_ENVELOPE" as const,
    conditionMark: "ENVELOPE_EXHAUSTED" as const
  })
});
export type ServeCrashClass = keyof typeof SERVE_CRASH_CLASSES;

export type AnswerForm =
  | { readonly kind: "VERDICT"; readonly text: string }
  | {
      readonly kind: "HYPOTHESIS_WITH_RESEARCH_PLAN";
      readonly hypothesis: string;
      readonly researchPlan: string;
    };

/**
 * W2 / F-VS11-1 — the kernel vocabulary member that says two synthesis seats
 * collapsed onto one provider identity. It has been declared in
 * `CONDITION_MARKS` and rendered by the UI as "Model diversity degraded" since
 * before this chain existed, and until now NOTHING emitted it: the only trace
 * of a collapsed identity was `SYNTHESIS_ROLE_REFS_IDENTICAL`, a `console.warn`
 * an operator sees once at seeding time (`packages/register/src/algorithm-policy.ts`).
 * That warning STAYS — it tells the operator at the moment the row is sealed.
 * This mark tells the READER of the answer, which is a different duty.
 */
export const DEGRADED_DIVERSITY_MARK = "DEGRADED-DIVERSITY" as const;

/**
 * Model scorecard A16 (R6): a member the assignment did not plan for a call
 * answered it because the planned one was unavailable — a runner-up in place of
 * its main (a switch during a call, a main absent at claim, a resumed pass), a
 * main in place of a runner-up the 80-20 split chose (A16c, controller carry
 * 12), or the debaters in place of a role whose pinned seats were all absent.
 * Minted by the RUNNER after the serve chain (a switch can happen at claim,
 * while authoring or inside synthesis), always with a typed record. A16c
 * (carry 15): the record is what the answer drawer shows END USERS, so it says
 * this in plain words and is aggregated per kind; the internals (role, seat,
 * routes, cause, key) live in the progress stream's switch events and on the
 * ledger rows, never in the record.
 */
export const BACKUP_MODEL_USED_MARK = "BACKUP-MODEL-USED" as const;

/** The two synthesis seats, named once so a disclosure cannot name only one. */
export const SYNTHESIS_ROLE_NAMES = Object.freeze(["SYNTHESIZER", "EVALUATOR"] as const);

/**
 * WHICH roles collapsed onto WHICH identity. A bare mark would tell a reader
 * that diversity is degraded without telling them how, and V-S11-1 requires the
 * provenance to be RECORDED, not merely flagged.
 */
export interface DegradedDiversityDisclosure {
  readonly roles: typeof SYNTHESIS_ROLE_NAMES;
  readonly identity: string;
}

/**
 * The emission RULE, kept separate from the chain so the condition is one
 * expression and can be read on its own.
 *
 * Same-identity operation is LEGITIMATE (V-S11-1, V-S11-GRADER): a deployment
 * with one available model runs the whole debate on it, and a grader sharing an
 * identity with the candidate is not contamination, because every step is a
 * fresh instance that never learns who produced what. So this does not refuse,
 * downgrade or warn — it DISCLOSES, which under those rulings is the whole
 * safeguard, and under goal line 26 is what every degradation owes a reader.
 *
 * The identity is read off the sealed refs. It is never "the first configured
 * provider" or any other positional guess — the same law J8 states one layer
 * down, where the ref is resolved to a gateway by lookup.
 */
export function deriveDegradedDiversity(
  controls: Pick<SynthesisLoopControls, "synthesizerRoleRef" | "evaluatorRoleRef">
): DegradedDiversityDisclosure | null {
  if (controls.synthesizerRoleRef !== controls.evaluatorRoleRef) return null;
  return Object.freeze({
    roles: SYNTHESIS_ROLE_NAMES,
    identity: controls.synthesizerRoleRef
  });
}

export interface ServeGateResult {
  readonly terminal: "SERVED" | "DOWNGRADED" | "BLOCKED" | "COMPONENTS_ONLY";
  readonly answerForm: AnswerForm | null;
  readonly factBundle: FactBundle;
  readonly gateTrace: readonly GateTrace[];
  readonly conditionMarks: readonly string[];
  readonly conformance: readonly ConformanceJudgement[];
  readonly coverageMode: "EXHAUSTIVE" | "SAMPLED" | "NOT_RUN";
  readonly segments: readonly ComposedSegment[];
  readonly compositionBudget: CompositionBudgetResolution;
  readonly confidenceBand: string | null;
  readonly bandCeiling: BandCeiling | null;
  /** T9: the digest handed to both roles, or null on a pre-digest crash. */
  readonly digest: SynthesisDigest | null;
  /** T9: one record per evaluator loop round, in order. Empty on a crash class. */
  readonly loopRounds: readonly SynthesisLoopRound[];
  /** T9: the objection still standing when the loop ended, or null. */
  readonly standingObjection: string | null;
  /**
   * W2 / F-VS11-1: the roles that collapsed onto one provider identity, set
   * exactly when `conditionMarks` carries `DEGRADED-DIVERSITY`. This is the
   * mark's detail, carried beside it the way `standingObjection` carries the
   * objection mark's and `bandCeiling` carries the band marks'.
   *
   * OPTIONAL, deliberately. Two fixtures outside this package construct a whole
   * `ServeGateResult` literal for answers sealed before the synthesis chain
   * existed (`tests/support/settledRun.ts`,
   * `tests/integration/serve-answer-content-encryption.test.ts`, whose comment
   * records the same collision when T9 added four required fields). A required
   * field here would make both a typecheck failure for a disclosure those
   * pre-T9 answers cannot have. Absent and null mean the same thing: no
   * collapse. Every result this module returns sets it explicitly.
   */
  readonly degradedDiversity?: DegradedDiversityDisclosure | null;
  /** T9: the crash class, when and only when the terminal is COMPONENTS_ONLY. */
  readonly crashClass: ServeCrashClass | null;
  readonly projections: {
    readonly reversalPoint: string;
    readonly buildsOnPrevious: FactBundle["buildsOnPrevious"];
    readonly memoryDisclosure: MemoryDisclosure | null;
  };
}

export function compositionEvidenceRequired(
  result: Pick<ServeGateResult, "terminal" | "coverageMode">
): boolean {
  return !(result.terminal === "COMPONENTS_ONLY" && result.coverageMode === "NOT_RUN");
}

/**
 * The ENVELOPE_EXHAUSTED crash class — a RESOURCE death, not a quality
 * judgement (goal 263-266). T17 owns keeping the ceiling big enough; T9 owns
 * what happens when it is hit anyway.
 *
 * F4 / goal 248-251: the `protectedCoreVerified` guard that used to throw here
 * was keyed on R9's GATE-HOOD, and R9 is no longer a gate — it is an evaluator
 * objection criterion. The guard is therefore KNOWINGLY RETIRED with it: an
 * exhausted envelope with no served statement takes this terminal even when
 * restatement failed, and never serves over budget. The restatement status is
 * still OBSERVED and DISCLOSED — it rides the trace as
 * `PROTECTED_CORE_GUARD_RETIRED` — it simply no longer decides.
 *
 * `PROTECTED_CORE_REFUSED_SKIP` stays and means what it always meant: the
 * protected-core battery rows refuse to be SKIPPED BY BUDGET. That is a
 * different proposition from R9's gate-hood and T9 does not touch it.
 */
export function createEnvelopeExhaustedResult(input: {
  readonly factBundle: FactBundle;
  readonly compositionBudget: CompositionBudgetResolution;
  readonly verifiedNodeIds: readonly string[];
  readonly skippedEnrichmentRows: readonly string[];
  readonly protectedCoreRestatement: ServeNode["restatementStatus"];
  readonly servedStatementExists: boolean;
}): ServeGateResult {
  if (input.verifiedNodeIds.length === 0) {
    throw new TypedDomainError("ENVELOPE_VERIFIED_NODE_SET_EMPTY", "Envelope hard stop requires inspected verified nodes");
  }
  if (input.servedStatementExists) {
    throw new TypedDomainError(
      "ENVELOPE_TERMINAL_OVER_SERVED_STATEMENT",
      "The envelope terminal replaces an UNSERVED statement; a served answer is never retracted into components-only"
    );
  }
  if (input.factBundle.conditionMarks.includes("DEFECT")) {
    throw new TypedDomainError("INDEPENDENT_BUDGET_MARKS_CONFLATED", "DEFECT and ENVELOPE_EXHAUSTED are independent terminals");
  }
  const conditionMarks = [...input.factBundle.conditionMarks];
  if (input.skippedEnrichmentRows.length > 0 && !conditionMarks.includes("SKIPPED-BY-BUDGET")) {
    conditionMarks.push("SKIPPED-BY-BUDGET");
  }
  if (!conditionMarks.includes("ENVELOPE_EXHAUSTED")) conditionMarks.push("ENVELOPE_EXHAUSTED");
  // J25: the gate trace does not survive to a reader — persistence keeps only
  // its LAST token in `verdict_unavailable.reason_ref`. So the retired guard's
  // disclosure is a MARK, which persists on the answer and both label switches
  // render. The trace token stays as well, for a reader of the whole path.
  const guardRetired = input.protectedCoreRestatement !== "PASS";
  if (guardRetired && !conditionMarks.includes(PROTECTED_CORE_GUARD_RETIRED_MARK)) {
    conditionMarks.push(PROTECTED_CORE_GUARD_RETIRED_MARK);
  }
  const gateTrace: LiveGateTrace[] = [];
  if (input.skippedEnrichmentRows.length > 0) gateTrace.push("ENVELOPE_ENRICHMENT_SKIPPED");
  gateTrace.push("PROTECTED_CORE_REFUSED_SKIP");
  if (guardRetired) gateTrace.push("PROTECTED_CORE_GUARD_RETIRED");
  gateTrace.push("ENVELOPE_EXHAUSTED", SERVE_CRASH_CLASSES.ENVELOPE_EXHAUSTED.gateTrace);
  return Object.freeze({
    terminal: SERVE_CRASH_CLASSES.ENVELOPE_EXHAUSTED.terminal,
    answerForm: null,
    factBundle: input.factBundle,
    gateTrace: Object.freeze(gateTrace),
    conditionMarks: Object.freeze(conditionMarks),
    conformance: Object.freeze([]),
    coverageMode: "NOT_RUN",
    segments: Object.freeze([]),
    compositionBudget: input.compositionBudget,
    confidenceBand: null,
    bandCeiling: null,
    digest: null,
    loopRounds: Object.freeze([]),
    standingObjection: null,
    // W2: the envelope terminal never receives the sealed role refs — it is
    // built from a budget verdict, not from `ServeGateInput` — so there is no
    // identity here to disclose, and inventing one would be the guess J8 forbids.
    degradedDiversity: null,
    crashClass: "ENVELOPE_EXHAUSTED",
    projections: Object.freeze({
      reversalPoint: input.factBundle.reversalPoint,
      buildsOnPrevious: input.factBundle.buildsOnPrevious,
      memoryDisclosure: input.factBundle.memoryDisclosure
    })
  });
}

/**
 * The COMPONENTS_ONLY constructor. It takes a CRASH CLASS, not a trace: after
 * T9 there is no other way to reach this terminal, so the enumerated set is
 * the only thing that can name it (goal 263-266, DoD "no non-crash path
 * returns COMPONENTS_ONLY").
 */
function componentsOnly(
  input: ServeGateInput,
  crashClass: Exclude<ServeCrashClass, "ENVELOPE_EXHAUSTED">,
  trace: readonly LiveGateTrace[],
  digest: SynthesisDigest | null
): ServeGateResult {
  const wiring = SERVE_CRASH_CLASSES[crashClass];
  return Object.freeze({
    terminal: wiring.terminal,
    answerForm: null,
    factBundle: input.factBundle,
    gateTrace: Object.freeze([...trace, wiring.gateTrace]),
    conditionMarks: Object.freeze(input.factBundle.conditionMarks.includes(wiring.conditionMark)
      ? [...input.factBundle.conditionMarks]
      : [...input.factBundle.conditionMarks, wiring.conditionMark]),
    conformance: Object.freeze([]),
    coverageMode: "NOT_RUN",
    segments: Object.freeze([]),
    compositionBudget: input.compositionBudget,
    confidenceBand: null,
    bandCeiling: null,
    digest,
    loopRounds: Object.freeze([]),
    standingObjection: null,
    // W2: a crash answer's mark set is the fact bundle's plus the crash class's,
    // by construction — the chain's own marks do not survive here (a compressed
    // digest loses `DIGEST-COMPRESSED` on this path too). The diversity
    // disclosure follows that existing rule rather than becoming its exception:
    // it is a property of the SERVED answer, and this terminal serves none.
    degradedDiversity: null,
    crashClass,
    projections: Object.freeze({
      reversalPoint: input.factBundle.reversalPoint,
      buildsOnPrevious: input.factBundle.buildsOnPrevious,
      memoryDisclosure: input.factBundle.memoryDisclosure
    })
  });
}

/**
 * T9 — the SYNTHESIS serve chain (goal-v4 222-270).
 *
 * What this used to be: five quality gates, each of which could end the run in
 * COMPONENTS_ONLY with a DEFECT mark — pre-compose R9, residual-objections-
 * empty, the composition byte budget, conformance, the Q51 locator block and
 * post-compose R9. What it is now: a digest, a synthesizer/evaluator loop, and
 * a serve. Their disposition, one by one (goal 248-262):
 *
 * - pre-compose R9 restatement → an EVALUATOR objection criterion. Its
 *   companion, the envelope terminal's `protectedCoreVerified` guard, was
 *   keyed on R9's gate-hood and is KNOWINGLY RETIRED with it (F4;
 *   `createEnvelopeExhaustedResult` above).
 * - residual-objections-empty → DELETED. Objections are now REQUIRED input to
 *   the digest's emphasis fields, so a gate demanding their absence is
 *   obsolete, not merely unused.
 * - composition byte budget → a code PRECONDITION inside the digest builder:
 *   tighten the per-node summaries and retry, then serve WITH the compression
 *   mark. It reaches a crash class only when the digest cannot exist at all.
 * - conformance ≤2 → an EVALUATOR objection criterion (citation tracing:
 *   every load-bearing claim traces to a digest node).
 * - the Q51 LOCATOR block → DELETED, unreachable by construction: it fired
 *   when a load-bearing LOOKED_UP node had no locator, and T4 now normalizes
 *   exactly that node to REASONING with a WAY-OF-KNOWING-DOWNGRADED mark
 *   before serve ever sees it, so no input can satisfy the old predicate. The
 *   Q51 DOWNGRADE limb is untouched — it is the answer FORM, which T13 owns.
 * - post-compose R9 → an EVALUATOR objection criterion.
 *
 * After this, COMPONENTS_ONLY has exactly four causes, all of them deaths
 * rather than quality judgements: `SERVE_CRASH_CLASSES`.
 */
export async function runServeGateChain(
  input: ServeGateInput,
  dependencies: ServeGateDependencies
): Promise<ServeGateResult> {
  const trace: LiveGateTrace[] = [];

  if (input.nodes.length === 0) {
    throw new TypedDomainError("SERVE_NODE_SET_EMPTY", "A serve chain requires at least one node");
  }
  if (!Number.isFinite(input.compositionBudget.bound) || input.compositionBudget.bound < 0) {
    throw new TypedDomainError("COMPOSITION_BUDGET_UNRESOLVED", "A V-ratified composition budget is required");
  }

  // ---- DIGEST (goal 223-231) -------------------------------------------
  const digestOutcome = buildSynthesisDigest({
    nodes: input.digestNodes,
    servedRootNodeId: input.servedRootNodeId,
    budgetBound: input.compositionBudget.bound
  });
  if (digestOutcome.kind === "DIGEST_CANNOT_EXIST") {
    // LOUD, never a silent subset: the enumerated crash class and its mark.
    trace.push("DIGEST_CANNOT_EXIST");
    return componentsOnly(input, "DIGEST_CANNOT_EXIST", trace, null);
  }
  const digest = digestOutcome.digest;
  trace.push("DIGEST_BUILT");
  if (digestOutcome.marks.length > 0) trace.push("DIGEST_COMPRESSED");

  // ---- LOOP (goal 232-247) ---------------------------------------------
  const nodeIds = new Set(input.nodes.map((node) => node.nodeId));
  const loadBearingNodeIds = new Set(
    input.nodes.filter((node) => node.loadBearing).map((node) => node.nodeId)
  );
  let loop: SynthesisLoopOutcome<readonly ComposedSegment[]>;
  try {
    loop = await runSynthesisLoop<readonly ComposedSegment[]>({
      controls: input.synthesisRoleControls,
      digest,
      codeLabel: input.codeLabel
    }, {
      synthesize: async (request) => {
        const produced = await dependencies.synthesize(request);
        const composed = produced.candidate;
        if (composed.length === 0) {
          // NO_ARTIFACT: the role answered with nothing to serve. A crash
          // class, not a quality judgement — hence a typed escape rather than
          // a terminal invented inside the loop.
          throw new TypedDomainError("SYNTHESIS_NO_ARTIFACT", "The synthesizer returned no segment to serve");
        }
        if (composed.some((segment) => segment.assertedNodeRefs.some((nodeRef) => !nodeIds.has(nodeRef)))) {
          throw new TypedDomainError("COMPOSITION_CONTRACT_ERROR", "A composed segment references a node outside the serve set");
        }
        if (composed.some((segment) =>
          segment.segmentId.trim().length === 0 || segment.text.trim().length === 0
        )) {
          throw new TypedDomainError("COMPOSITION_CONTRACT_ERROR", "A composed segment carries no id or no text");
        }
        if (new Set(composed.map((segment) => segment.segmentId)).size !== composed.length) {
          throw new TypedDomainError("COMPOSITION_CONTRACT_ERROR", "Composed segment ids must be stable and unique");
        }
        return {
          candidate: composed.map((segment) => Object.freeze({
            ...segment,
            loadBearing: segment.servedNumberRefs.length > 0
              || segment.assertedNodeRefs.some((nodeRef) => loadBearingNodeIds.has(nodeRef))
          })),
          // The adapter's OWN recorded reference and producer identity travel
          // through unchanged.
          candidateRef: produced.candidateRef,
          candidateCallSiteKey: produced.candidateCallSiteKey
        };
      },
      evaluate: (request) => dependencies.evaluate(request),
      readCandidateStatement: (candidate) => candidate.map((segment) => segment.text).join("\n")
    });
  } catch (error) {
    if (error instanceof TypedDomainError && error.code === "SYNTHESIS_NO_ARTIFACT") {
      return componentsOnly(input, "NO_ARTIFACT", trace, digest);
    }
    if (error instanceof TypedDomainError && error.code === "SYNTHESIS_TRANSPORT_DEATH") {
      return componentsOnly(input, "TRANSPORT_DEATH", trace, digest);
    }
    throw error;
  }

  const segments = loop.candidate;
  // `serve_state` reads this pair (COMPOSED vs RECOMPOSED_ONCE); a loop that
  // needed a second round recomposed exactly once, by the same definition the
  // retired composition retry used.
  trace.push(loop.rounds.length > 1 ? "RECOMPOSED_ONCE" : "COMPOSED");
  trace.push(loop.standingObjection === null ? "SYNTHESIS_LOOP_SATISFIED" : "SYNTHESIS_LOOP_EXHAUSTED");
  if (loop.standingObjection !== null) trace.push("SYNTHESIS_OBJECTION_STANDING");

  // The retired conformance record now holds the evaluator's CITATION TRACING
  // criterion, per segment. The evaluator traces every load-bearing claim, so
  // the coverage is exhaustive by construction — there is no sample any more.
  const finalCriteria = loop.rounds.at(-1)!.verdict.criteria;
  const conformance: readonly ConformanceJudgement[] = Object.freeze(segments.map((segment) => Object.freeze({
    segmentId: segment.segmentId,
    state: "JUDGED" as const,
    conforms: finalCriteria.citationTracing
  })));
  const coverageMode: ServeGateResult["coverageMode"] = "EXHAUSTIVE";

  /**
   * T12 + T13 (S08) — the CITED set: what the served statement actually rests on.
   *
   * One set answers both questions the goal asks here: what FORM the answer may
   * take (T13's honest downgrade) and how CONFIDENT it may claim to be (T12's
   * band basis). That set is the nodes the composed statement CITES, restricted
   * to the segments conformance actually verified.
   *
   * Two exclusions, each for its own reason:
   *  · a served node the statement never mentions did not carry the answer, so
   *    it may not lift the band or hold off a downgrade;
   *  · a citation inside a segment conformance never sampled was checked by
   *    nobody, so it is not evidence either (the goal's own parenthesis:
   *    "conformance-verified set").
   *
   * Before this, both read `input.nodes.filter(loadBearing)` — the serve set,
   * which `buildFixedSingleRootServeNodes` fixes at exactly one root. That
   * one-node basis is the STRUCTURAL origin of the forced 0/1 way-of-knowing
   * shares the goal names; T10 replaced the SELECTION of that root, not the set,
   * so the basis had to stop reading the set.
   */
  /**
   * THE COUPLING, RESTATED AT THE T9B MERGE — do not read the pre-merge version
   * of this comment, which described a mechanism this chain no longer has.
   *
   * S08 wrote here that testing `state` alone is safe because a
   * `!conformance.every((judgement) => judgement.conforms)` guard upstream
   * returns componentsOnly before control arrives, and warned in the same
   * breath: "whoever moves either piece must move both". T9 moved one piece —
   * it retired the three-state sampled conformance gate into a single EVALUATOR
   * criterion, and the synthesis loop SERVES a standing objection rather than
   * withholding the answer. The guard went with it.
   *
   * So `conforms` is tested HERE now (V ruling, 2026-09-03, finding F-T9B-1):
   * a run whose citation tracing failed must not have its citations counted
   * into the confidence band. Both of S08's axes are live again, reached
   * through T9's one criterion instead of three sampled states:
   *   · `state !== "NOT_SAMPLED"` — vacuous at this tree, because every
   *     judgement is minted JUDGED and `coverageMode` is EXHAUSTIVE. Kept
   *     deliberately, not tidied: it costs nothing and is correct again the
   *     moment a sampling path returns.
   *   · `conforms` — the live one. Under this chain every judgement carries the
   *     same `finalCriteria.citationTracing`, so a failed tracing criterion
   *     empties the cited set. That case does NOT reach S08's empty-basis guard
   *     below — it is separated out at `citationTracingFailed`, serves what was
   *     composed, and reports the band at the register row's FLOOR. The guard
   *     still refuses the different input it was written for: a statement that
   *     cites nothing while tracing SUCCEEDED.
   *
   * This is deliberately NOT a fifth COMPONENTS_ONLY crash class, and not a
   * refusal either. goal-v4 re-routes the conformance gate to an objection
   * criterion, closes the terminal at four ("no non-crash path returns
   * COMPONENTS_ONLY"), and says a run reaching its round bound with the
   * evaluator still objecting SERVES REGARDLESS. The purpose V ruled is
   * satisfied without touching any of that.
   */
  const verifiedSegmentIds = new Set(
    conformance
      .filter((judgement) => judgement.state !== "NOT_SAMPLED" && judgement.conforms)
      .map((judgement) => judgement.segmentId)
  );
  const citedNodeIds = new Set(
    segments
      .filter((segment) => verifiedSegmentIds.has(segment.segmentId))
      .flatMap((segment) => [...segment.assertedNodeRefs])
  );
  const citedNodes = input.nodes.filter((node) => citedNodeIds.has(node.nodeId));
  /**
   * V ruling 2026-09-03 (F-T9B-1): an exhausted CITATION-TRACING objection does
   * not end the answer — goal-v4 says a run that reaches its round bound with
   * the evaluator still objecting SERVES REGARDLESS, with the objection riding
   * it as a visible mark. So this case is separated from S08's empty-basis
   * guard below, which exists for a different input: a statement that cites
   * nothing at all, where `[].every(...)` would otherwise downgrade on a
   * vacuous truth. Here the cited set is empty for a KNOWN reason and the
   * downgrade is the honest answer rather than an accident.
   */
  const citationTracingFailed = !finalCriteria.citationTracing;
  if (citedNodes.length === 0 && !citationTracingFailed) {
    // Banding on an empty basis is the silent degradation this gate exists to
    // refuse: `deriveBandCeiling` would reject it downstream anyway, but the
    // FORM decision happens first, and `[].every(...)` is `true` — an uncited
    // statement would otherwise downgrade itself on a vacuous truth.
    throw new TypedDomainError(
      "SERVED_STATEMENT_CITES_NO_VERIFIED_NODE",
      "A served statement must cite at least one conformance-verified node: its form and its confidence band are both read from what it cites"
    );
  }

  // ---- SERVE ------------------------------------------------------------
  let terminal: ServeGateResult["terminal"];
  let answerForm: AnswerForm;
  // The Q51 LOCATOR block that stood here on integration is NOT reinstated: T9
  // deleted it as unreachable by construction (see this function's header —
  // T4 normalizes a locator-less load-bearing LOOKED_UP node to REASONING with
  // a WAY-OF-KNOWING-DOWNGRADED mark before serve is entered). The Q51
  // DOWNGRADE limb below is untouched and now reads S08's CITED set, which is
  // what T9's header already assigned to T13.
  /**
   * THE TWO CAUSES OF AN EMPTY CITED SET ARE SEPARATED HERE (V ruling
   * 2026-09-03). Before this they collapsed onto one path, because
   * `[].every(...)` is `true`: "no verified cited node, because tracing failed"
   * fell into T13's REASONING-only limb, which is right about the terminal and
   * wrong about the FORM. That limb requires a hypothesis AND a research plan,
   * so a one-segment candidate crashed with COMPOSITION_CONTRACT_ERROR before
   * any served result carrying the mark existed — and one segment is squarely
   * within the production contract, since the synthesizer is asked for two only
   * when the cited nodes rest on reasoning alone.
   *
   * Serving after the round bound must not depend on how many segments the
   * synthesizer produced, so this arm serves WHATEVER WAS COMPOSED, at any
   * count. It is DOWNGRADED and carries the standing-objection mark and the
   * floor band; those three together say the answer is weak and why. Splitting
   * one segment into a hypothesis and a plan it does not contain would be
   * fabrication, so the form is the composed statement itself.
   */
  if (citationTracingFailed) {
    trace.push("GATE4_Q51_DOWNGRADE");
    terminal = "DOWNGRADED";
    answerForm = { kind: "VERDICT", text: segments.map((segment) => segment.text).join("\n") };
  } else if (citedNodes.every((node) => node.wayOfKnowing === "REASONING")) {
    if (segments.length < 2 || segments[0] === undefined || segments[1] === undefined) {
      throw new TypedDomainError(
        "COMPOSITION_CONTRACT_ERROR",
        "A reasoning answer requires both a hypothesis and a research-plan segment"
      );
    }
    trace.push("GATE4_Q51_DOWNGRADE");
    terminal = "DOWNGRADED";
    answerForm = {
      kind: "HYPOTHESIS_WITH_RESEARCH_PLAN",
      hypothesis: segments[0].text,
      researchPlan: segments[1].text
    };
  } else {
    trace.push("GATE4_Q51_PASS");
    terminal = "SERVED";
    answerForm = { kind: "VERDICT", text: segments.map((segment) => segment.text).join("\n") };
  }

  // The POST_COMPOSE_R9 call that stood here on integration is NOT reinstated:
  // T9 retired post-compose R9 into an evaluator objection criterion (this
  // function's header, goal 248-262), and `dependencies.postComposeR9` no
  // longer exists on ServeGateDependencies.
  // T12: counted over the CITED set derived above — the same set T13's form
  // decision read, so an answer's shape and its confidence can never describe
  // different evidence.
  const basis = {
    LOOKED_UP: citedNodes.filter((node) => node.wayOfKnowing === "LOOKED_UP").length,
    // F5 / DECISIONS J4 do-not-tidy: T4 removed RAN from the judge schema, so
    // this bucket can only be 0 today. It stays. The register's cut matrix and
    // the persisted `band_ceiling.basis` both still name RAN, and the goal
    // parks enum-reachability lint out of scope — deleting it is a TICKET.
    RAN: citedNodes.filter((node) => node.wayOfKnowing === "RAN").length,
    REASONING: citedNodes.filter((node) => node.wayOfKnowing === "REASONING").length
  };
  /**
   * The ceiling is ALWAYS derived. When citation tracing failed the basis above
   * is empty, and `deriveBandCeiling` answers that with the register row's FLOOR
   * band — a value, which V chose over an absence — built from the row entry
   * that names that band.
   *
   * This does NOT touch the LABEL. Confirm-item 3 and the frozen S06 spec rule
   * that a standing round-3 objection does not move the served label, which is
   * code-derived from the propagated numbers BEFORE synthesis runs; an
   * objection reaching back into it is exactly the cycle that clause forbids.
   */
  const ceilingDecision = dependencies.applyBandCeiling({
    basis,
    candidateConfidenceBand: input.candidateConfidenceBand
  });
  validateBandCeilingDecision(ceilingDecision, input.candidateConfidenceBand, basis);
  trace.push(ceilingDecision.kind === "CAPPED" ? "BAND_CEILING_CAPPED" : "BAND_CEILING_PASS", "SERVE");

  const conditionMarks = [...input.factBundle.conditionMarks];
  for (const mark of [...digestOutcome.marks, ...loop.marks]) {
    if (!conditionMarks.includes(mark)) conditionMarks.push(mark);
  }
  /**
   * W2 / F-VS11-1. The two identities were resolved for this run above, where
   * `input.synthesisRoleControls` was handed to the loop; this is the same
   * sealed pair, and the served answer is where a reader can see it. Emitted
   * from the CONTROLS, never from the console warning — a log line is not a
   * disclosure to anyone but an operator reading startup output.
   */
  const degradedDiversity = deriveDegradedDiversity(input.synthesisRoleControls);
  if (degradedDiversity !== null && !conditionMarks.includes(DEGRADED_DIVERSITY_MARK)) {
    conditionMarks.push(DEGRADED_DIVERSITY_MARK);
  }
  return Object.freeze({
    terminal,
    answerForm,
    factBundle: input.factBundle,
    gateTrace: Object.freeze(trace),
    conditionMarks: Object.freeze(conditionMarks),
    conformance,
    coverageMode,
    segments,
    compositionBudget: input.compositionBudget,
    confidenceBand: ceilingDecision.confidenceBand,
    bandCeiling: ceilingDecision.ceiling,
    digest,
    loopRounds: loop.rounds,
    standingObjection: loop.standingObjection,
    degradedDiversity,
    crashClass: null,
    projections: Object.freeze({
      reversalPoint: input.factBundle.reversalPoint,
      buildsOnPrevious: input.factBundle.buildsOnPrevious,
      memoryDisclosure: input.factBundle.memoryDisclosure
    })
  });
}

const SERVE_ITEM_STATUSES = ["READY", "PENDING", "ERROR"] as const;
type ServeItemStatus = typeof SERVE_ITEM_STATUSES[number];

export interface ServeItem {
  readonly nodeId: string;
  readonly status: ServeItemStatus;
  readonly reason?: string | null;
}

export function validateServeItems(input: {
  readonly ledgerProduced: boolean;
  readonly items: unknown;
  readonly currentNodeIds: readonly string[];
}): readonly ServeItem[] {
  if (!input.ledgerProduced) {
    throw new TypedDomainError("SERVE_OUTPUT_NOT_FROM_LEDGER", "Serve output must be ledger-produced");
  }
  if (!Array.isArray(input.items)) {
    throw new TypedDomainError("SERVE_ITEMS_NOT_A_LIST", "Serve items must be a list");
  }
  for (const item of input.items) {
    if (typeof item !== "object" || item === null || !("nodeId" in item) || !("status" in item)
      || typeof item.nodeId !== "string" || typeof item.status !== "string") {
      throw new TypedDomainError("SERVE_ITEM_INVALID", "Every serve item must validate");
    }
    if (!(SERVE_ITEM_STATUSES as readonly string[]).includes(item.status)) {
      throw new TypedDomainError("SERVE_STATUS_UNKNOWN", `Unknown serve status: ${item.status}`);
    }
    if (!input.currentNodeIds.includes(item.nodeId)) {
      throw new TypedDomainError("SERVE_ITEM_OUT_OF_NODE_SET", `Node ${item.nodeId} is not current`);
    }
  }
  return input.items as readonly ServeItem[];
}

const SECRET_MARKER = /(?:authorization|bearer|api[_-]?key|token|secret)/i;

export function sanitizeServeItem(input: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const debug = typeof input.debug === "object" && input.debug !== null && "contractVersion" in input.debug
    && typeof input.debug.contractVersion === "string"
    ? { contractVersion: input.debug.contractVersion }
    : undefined;
  const reason = typeof input.reason === "string" && !SECRET_MARKER.test(input.reason) ? input.reason : null;
  return Object.freeze({
    nodeId: input.nodeId,
    status: input.status,
    ...(debug === undefined ? {} : { debug }),
    ...(Object.hasOwn(input, "reason") ? { reason } : {})
  });
}

export function reconcileServeItems(input: {
  readonly currentNodes: readonly { readonly nodeId: string; readonly workActive: boolean }[];
  readonly items: readonly ServeItem[];
}): readonly ServeItem[] {
  const byNode = new Map(input.items.map((item) => [item.nodeId, item]));
  return input.currentNodes.map((node) => byNode.get(node.nodeId) ?? (node.workActive
    ? { nodeId: node.nodeId, status: "PENDING" as const }
    : { nodeId: node.nodeId, status: "ERROR" as const, reason: "MISSING_COMPLETED_ITEM" }));
}

export function deriveWorkReadState(input: {
  readonly storedState: "ACTIVE" | "DONE" | "FAILED";
  readonly deadline: Date | null;
  readonly readAt: Date;
}): { readonly state: "ACTIVE" | "DONE" | "FAILED"; readonly reason?: "DEADLINE_EXPIRED" } {
  return input.storedState === "ACTIVE" && input.deadline !== null && input.readAt > input.deadline
    ? { state: "FAILED", reason: "DEADLINE_EXPIRED" }
    : { state: input.storedState };
}

/**
 * T11 (goal 196-221) — the three-state verdict label.
 *
 * A label input is either MEASURED or ABSENT. ABSENT is a RUNTIME value with a
 * reason, never NaN and never a silent zero: a single servable root has no
 * runner-up to measure a margin against, and a panel that produced fewer than
 * two parseable judgements has no dispersion to compare (s04 `measureDispersion`
 * returns exactly that shape).
 */
export type VerdictLabelQuantity =
  | { readonly kind: "MEASURED"; readonly value: number }
  | { readonly kind: "ABSENT"; readonly reason: string };

/**
 * gamma, the two cuts and the disagreement threshold, as the caller read them
 * from T16's sealed register rows (`readVerdictLabelControls`). This module
 * carries NO default for any of them — a label derived from a value this file
 * invented would be uncalibratable and untunable, which is what the sealed rows
 * exist to prevent (goal 39-40).
 */
export interface VerdictLabelControls {
  readonly gamma: number;
  readonly highCut: number;
  readonly lowCut: number;
  readonly disagreementThreshold: number;
}

export interface VerdictLabelBasis {
  /** The served root's propagated strength. */
  readonly winner: number;
  /** The served root's margin over the runner-up root. */
  readonly margin: VerdictLabelQuantity;
  /**
   * The recorded panel dispersion of the WINNING root's reduced judgement
   * (T3's `dispersion` field), on T16's seeded scale.
   */
  readonly disagreement: VerdictLabelQuantity;
  readonly controls: VerdictLabelControls;
}

export const LABEL_BASIS_INCOMPLETE_MARK = "LABEL-BASIS-INCOMPLETE" as const;

export type VerdictLabelTrigger =
  | "BASIS_INCOMPLETE"
  | "BELOW_LOW_CUT"
  | "MARGIN_WITHIN_GAMMA"
  | "DISAGREEMENT_AT_THRESHOLD"
  | "AT_OR_ABOVE_HIGH_CUT"
  | "MID_BAND"
  // Engine 2 (R2b): the comparing judges decided (rung 5); on a path run (V4 start step, Task 44), the main answer's
  // trust word decided (rung 5 too).
  | EngineVerdictTrigger;

export interface VerdictLabelDerivation {
  /** SPLIT ("Contested", owner ruling E8) only from the comparing judges; the ladder never gives it. */
  readonly label: "SUPPORTED" | "CONTESTED" | "UNSUPPORTED" | "SPLIT";
  /**
   * The ladder rung that decided, 0-4 as goal lines 199-207 number them; 5: the comparing judges (engine 2), or on a
   * path run the main answer's trust word (V4 start step, Task 44).
   */
  readonly rung: 0 | 1 | 2 | 3 | 4 | 5;
  readonly trigger: VerdictLabelTrigger;
  /** Which basis limbs were ABSENT; empty unless rung 0 fired. */
  readonly basisAbsence: readonly ("MARGIN" | "DISAGREEMENT")[];
  readonly marks: readonly (typeof LABEL_BASIS_INCOMPLETE_MARK)[];
}

function assertLabelNumber(value: number, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypedDomainError(
      "VERDICT_LABEL_INPUT_INVALID",
      `${label} must be a finite number; an unmeasurable input is ABSENT with a reason, never NaN`
    );
  }
  return value;
}

/**
 * The ORDERED, TOTAL, DISJOINT ladder, defined over the runtime domain with
 * absent inputs included (goal 197-207). Exactly one rung fires at every point:
 * the FIRST whose guard holds. Nothing here consults the round-3 evaluator
 * objection — the derivation is acyclic and runs BEFORE synthesis, from the
 * propagated numbers only (confirm-item 3, default NO).
 */
export function deriveVerdictLabel(input: VerdictLabelBasis): VerdictLabelDerivation {
  const { gamma, highCut, lowCut, disagreementThreshold } = input.controls;
  for (const [value, label] of [
    [gamma, "gamma"], [highCut, "the high cut"], [lowCut, "the low cut"],
    [disagreementThreshold, "the disagreement threshold"]
  ] as const) assertLabelNumber(value, label);
  if (!(lowCut < highCut)) {
    throw new TypedDomainError(
      "VERDICT_LABEL_CONTROLS_INVALID",
      "The low cut must sit strictly below the high cut"
    );
  }
  const winner = assertLabelNumber(input.winner, "the winning strength");
  const margin = input.margin;
  const disagreement = input.disagreement;
  if (margin.kind === "MEASURED") assertLabelNumber(margin.value, "the margin");
  if (disagreement.kind === "MEASURED") assertLabelNumber(disagreement.value, "the disagreement");

  // Rung 0 — the basis itself is incomplete.
  if (margin.kind === "ABSENT" || disagreement.kind === "ABSENT") {
    return Object.freeze({
      label: "CONTESTED", rung: 0, trigger: "BASIS_INCOMPLETE",
      basisAbsence: Object.freeze([
        ...(margin.kind === "ABSENT" ? ["MARGIN" as const] : []),
        ...(disagreement.kind === "ABSENT" ? ["DISAGREEMENT" as const] : [])
      ]),
      marks: Object.freeze([LABEL_BASIS_INCOMPLETE_MARK])
    });
  }
  const noAbsence = Object.freeze([]) as readonly ("MARGIN" | "DISAGREEMENT")[];
  const noMarks = Object.freeze([]) as readonly (typeof LABEL_BASIS_INCOMPLETE_MARK)[];

  // Rung 1 — below the low cut.
  if (winner < lowCut) {
    return Object.freeze({
      label: "UNSUPPORTED", rung: 1, trigger: "BELOW_LOW_CUT",
      basisAbsence: noAbsence, marks: noMarks
    });
  }
  // Rung 2 — a tie-adjacent margin, or a panel that disagreed at the threshold.
  const marginWithinGamma = margin.value <= gamma;
  if (marginWithinGamma || disagreement.value >= disagreementThreshold) {
    return Object.freeze({
      label: "CONTESTED", rung: 2,
      trigger: marginWithinGamma ? "MARGIN_WITHIN_GAMMA" : "DISAGREEMENT_AT_THRESHOLD",
      basisAbsence: noAbsence, marks: noMarks
    });
  }
  // Rung 3 — at or above the high cut, with a clear margin and low disagreement.
  if (winner >= highCut) {
    return Object.freeze({
      label: "SUPPORTED", rung: 3, trigger: "AT_OR_ABOVE_HIGH_CUT",
      basisAbsence: noAbsence, marks: noMarks
    });
  }
  // Rung 4 — the mid band: low <= winner < high.
  return Object.freeze({
    label: "CONTESTED", rung: 4, trigger: "MID_BAND",
    basisAbsence: noAbsence, marks: noMarks
  });
}

/**
 * The served answer's verdict projection: exactly one of a label or an
 * unavailability reason (the contract refuses both and neither). The label
 * is the one the runner derived before synthesis — never a constant this
 * function chose.
 */
export function deriveHonestVerdict(input: {
  readonly usableBasis: boolean;
  readonly reasonRef: string;
  /**
   * Engine 2 (spec 2026-10-15 §4.4; R2b): the label the comparing judges' votes gave (`verdictDerivationOfJudges`), or a
   * path debate's main trust word's (`verdictDerivationOfPaths`), derived before synthesis. A servable answer's label
   * comes from it alone (an answer that carries no label has none: the unusable-basis return comes first).
   */
  readonly judgesDerivation?: VerdictLabelDerivation | null;
}):
  | {
      readonly verdictState: VerdictLabelDerivation["label"];
      readonly confidenceBand: null;
      readonly unavailable: null;
      readonly derivation: VerdictLabelDerivation;
    }
  | {
      readonly verdictState: null;
      readonly confidenceBand: null;
      readonly unavailable: { readonly reasonRef: string };
      readonly derivation: null;
    } {
  if (!input.usableBasis) {
    return { verdictState: null, confidenceBand: null, unavailable: { reasonRef: input.reasonRef }, derivation: null };
  }
  const judgesDerivation = input.judgesDerivation ?? null;
  if (judgesDerivation === null) {
    throw new TypedDomainError(
      "VERDICT_LABEL_BASIS_UNRESOLVED",
      "A servable answer must carry the label the runner derived (the comparing judges' or its paths'); no label is invented here"
    );
  }
  return { verdictState: judgesDerivation.label, confidenceBand: null, unavailable: null, derivation: judgesDerivation };
}

export function projectProvenance(input: {
  readonly sourceRef: string;
  readonly producer: string;
  readonly replayHandle: string;
  readonly perSide: {
    readonly support: readonly string[];
    readonly attack: readonly string[];
  };
}, flip: {
  readonly layer2Enabled: boolean;
  readonly registerRowKey: string;
  readonly registerVersion: number;
  readonly sourceRef: string;
}): Readonly<Record<string, unknown>> {
  const layering = Object.freeze({
    registerRowKey: flip.registerRowKey,
    registerVersion: flip.registerVersion,
    sourceRef: flip.sourceRef,
    layer: flip.layer2Enabled ? 2 : 1
  });
  return Object.freeze({
    sourceRef: input.sourceRef,
    producer: input.producer,
    replayHandle: input.replayHandle,
    ...(flip.layer2Enabled ? { perSide: input.perSide } : {}),
    layering
  });
}

export interface ServedNumberEvent {
  readonly status: "PRESENT" | "EVICTED";
  readonly reason: string | null;
  readonly atSequence: number;
}

export function foldServedNumberEvents(events: readonly ServedNumberEvent[], throughSequence?: number): {
  readonly status: ServedNumberEvent["status"];
  readonly reason: string | null;
} {
  const latest = events
    .filter((event) => throughSequence === undefined || event.atSequence <= throughSequence)
    .sort((left, right) => left.atSequence - right.atSequence)
    .at(-1);
  if (latest === undefined) {
    throw new TypedDomainError("EMPTY_EVENT_STREAM", "A served number must have at least one status event");
  }
  return { status: latest.status, reason: latest.reason };
}

export function deriveAnswerServeState(input: {
  readonly sealedServeState: "COMPOSED" | "RECOMPOSED_ONCE" | "COMPONENTS_ONLY";
  readonly numberEvents: readonly ServedNumberEvent[];
  readonly readMode: "CURRENT" | "SEALED_VERSION";
}): {
  readonly serveState: "COMPOSED" | "RECOMPOSED_ONCE" | "COMPONENTS_ONLY";
  readonly conditionMarks: readonly "DEFECT"[];
} {
  if (input.readMode === "SEALED_VERSION") {
    return { serveState: input.sealedServeState, conditionMarks: [] };
  }
  const evicted = input.numberEvents.some((event) => event.status === "EVICTED");
  return evicted
    ? { serveState: "COMPONENTS_ONLY", conditionMarks: ["DEFECT"] }
    : { serveState: input.sealedServeState, conditionMarks: [] };
}

export interface ReplaySelfTestInput {
  readonly stored: number;
  readonly recomputed: number;
  readonly servedNumberId: string;
}

export function decideReplayEviction(input: ReplaySelfTestInput):
  | { readonly kind: "UNCHANGED" }
  | { readonly kind: "EVICT"; readonly servedNumberId: string; readonly mark: "MISSING-NUMBER" } {
  return Object.is(input.stored, input.recomputed)
    ? { kind: "UNCHANGED" }
    : { kind: "EVICT", servedNumberId: input.servedNumberId, mark: "MISSING-NUMBER" };
}

/** T9 / J25 — one loop round as a READER gets it back from the database. */
export interface PersistedSynthesisRound {
  readonly round: number;
  readonly synthesizerStage: "INITIAL" | "RETRY";
  /**
   * Typed, PRODUCER-BOUND `ledger.raw_artifact` keys. Each was resolved through
   * the ledger entry that recorded it before the answer committed, so it names
   * the artifact this run produced at that call site — not merely an artifact
   * that happens to share the run.
   */
  readonly candidateArtifactRef: string;
  readonly candidateCallSiteKey: string;
  readonly evaluatorArtifactRef: string;
  readonly evaluatorCallSiteKey: string;
  readonly evaluatorSatisfied: boolean;
}

export interface PersistServeInput {
  readonly runId: string;
  readonly workItemId: string;
  readonly synthesisCheckRequest?: true;
  readonly factBundleVersion: number;
  readonly factBundleContentHash: string;
  readonly factBundle: FactBundle;
  readonly result: ServeGateResult;
  readonly segments: readonly ComposedSegment[];
  readonly compositionRawArtifactRef: string | null;
  readonly compositionAttempt: number;
  readonly conformanceRawArtifactRefs: readonly string[];
  readonly conditionMarkRecords?: readonly PersistableConditionMarkRecord[];
  readonly servedNumber: {
    readonly numberRef: string;
    readonly value: number;
    readonly numberKind: string;
    readonly sourceRef: string;
    readonly producer: string;
    readonly replayHandle: string;
    readonly propagationRunId: string;
  } | null;
  /**
   * Engine 2 (R2b): the label record the runner derived BEFORE synthesis (the comparing judges', or a path debate's main
   * trust word's). Required whenever the answer will carry a label (a served number on a SERVED/DOWNGRADED terminal);
   * omitted on the DR-184 superseding path, which preserves the prior answer's projection.
   */
  readonly judgesDerivation?: VerdictLabelDerivation | null;
  /** DR-184: append a new immutable version of an already-served answer. */
  readonly supersedes?: { readonly answerId: string };
}

export interface ReviewCatchUpSource {
  readonly askerId: string;
  readonly answerId: string;
  readonly answerVersion: number;
  readonly workItemId: string;
  readonly answer: Answer;
  readonly factBundle: FactBundle;
  readonly factBundleContentHash: string;
  readonly factBundleVersion: number;
  readonly servedNumber: {
    readonly nodeId: string;
    readonly numberRef: string;
    readonly value: number;
    readonly numberKind: string;
    readonly sourceRef: string;
    readonly producer: string;
    readonly replayHandle: string;
    readonly propagationRunId: string;
  } | null;
}

export interface MemoryQuestionRegistration {
  readonly runId: string;
  readonly questionLine: string;
  readonly callerScope: string;
  readonly askerScope: string;
  readonly asOf: string;
  readonly policyVersion: number;
  readonly pullPolicy?: MemoryPullPolicy;
}

export interface ConditionMarkRecord {
  // J13(b): PANEL-PARTIAL and PANEL-DEGRADED-SINGLE-VOICE are node-scope panel
  // degradation disclosures; the record union must name them or the runner cannot
  // project the mark the kernel now mints.
  // T7 / S3-2: BRANCH-FROZEN-LOW-LEVERAGE is the adaptive-stopping freeze
  // disclosure; S6-1 / T11: LABEL-BASIS-INCOMPLETE is the served label's
  // incomplete-basis disclosure; F4 / T9: PROTECTED-CORE-GUARD-RETIRED is the
  // knowingly-retired R9 guard disclosure. The runner cannot project a mark the
  // kernel mints unless the record union names it, so ALL THREE lanes' mints are
  // named here (T9B merge). Union order is not semantic; it mirrors the kernel's
  // mid-list placement.
  readonly mark: "SKIPPED-BY-BUDGET" | "ENVELOPE_EXHAUSTED" | "PROTECTED-CORE-GUARD-RETIRED" | "OWED-CHECK-UNEXECUTED" | "UNRESOLVED-TYPE-FALLBACK" | "UNSERVED-MAKER-POSITION" | "SINGLE-LINEAGE" | "CRITIQUE-UNAVAILABLE" | "HIDDEN-UNJUDGEABLE" | "DERIVED-STANDING-UNREVIEWED" | "HIDDEN-LOW-SCORE" | "UNAUTHORED-BRANCH-HALTED" | "WAY-OF-KNOWING-DOWNGRADED" | "PANEL-PARTIAL" | "PANEL-DEGRADED-SINGLE-VOICE" | "BRANCH-FROZEN-LOW-LEVERAGE" | "LABEL-BASIS-INCOMPLETE" | "BACKUP-MODEL-USED" | DebateShapeMark | EngineMark;
  readonly scope: "answer" | "node";
  readonly subjectRef: string;
  readonly reason: string;
  readonly liftPath: string | null;
  /**
   * The rule a FRESH selection recorded. Live vocabulary only: a new selection
   * cannot even express a retired rule (T10 / codex r1 B3). A record carried
   * forward from an older answer version uses `PreservedConditionMarkRecord`.
   */
  readonly servedRootRule: ServedRootRule | null;
  readonly affectedNodeIds: readonly string[];
  readonly callSiteKey?: string | null;
  readonly plannedLegCount?: number | null;
  readonly terminalTransportOutcome?: "TIMED_OUT" | "FAILED" | null;
  /**
   * T6 / S4-2 / J14 (+ ADDENDUM) — the second route into class H/D: the review
   * LANDED and said it could not judge. Exactly one of this and
   * `terminalTransportOutcome` is set on a class-H or class-D record.
   *
   * `cannot-assess` is the ONLY value this arm can take. `agree` and `dispute`
   * both SEED judged standing, so neither can ever be the reason a node is
   * unjudged; admitting them made the disclosure a writable lie (codex r1 B1).
   * The provenance for this arm is not supplied by the caller — it is looked up
   * in the ledger by `resolveTrueUnjudgedReasons` and written under a composite
   * foreign key, so the record cannot name a review it does not have.
   */
  readonly reviewOutcome?: "cannot-assess" | null;
  readonly hiddenStrength?: number | null;
  readonly hiddenScoreThreshold?: number | null;
  readonly hiddenScoreThresholdSourceRef?: string | null;
  readonly excludedFromServedNumber?: boolean | null;
  readonly judgedBasisCount?: number | null;
}

/**
 * A record carried forward onto a NEW VERSION of an existing answer (DR-184
 * catch-up). It may carry a RETIRED rule, because the version it describes was
 * selected under that rule and relabelling it would falsify the record. This is
 * the only shape allowed to hold one, and only on a superseding write — the law
 * is enforced at `persist`, which names it if it is broken.
 */
export type PreservedConditionMarkRecord =
  Omit<ConditionMarkRecord, "servedRootRule">
  & { readonly servedRootRule: ServedRootRuleHistory | null };

/** Either shape; `persist` decides which is lawful from `supersedes`. */
export type PersistableConditionMarkRecord = ConditionMarkRecord | PreservedConditionMarkRecord;

const REQUIRED_CONDITION_MARK_RECORDS = Object.freeze([
  "SKIPPED-BY-BUDGET",
  "ENVELOPE_EXHAUSTED",
  "OWED-CHECK-UNEXECUTED",
  "UNRESOLVED-TYPE-FALLBACK",
  "UNSERVED-MAKER-POSITION",
  "SINGLE-LINEAGE",
  "CRITIQUE-UNAVAILABLE",
  "HIDDEN-UNJUDGEABLE",
  "DERIVED-STANDING-UNREVIEWED",
  "HIDDEN-LOW-SCORE",
  "UNAUTHORED-BRANCH-HALTED",
  // T11: a label derived without a complete basis is disclosed on the answer it
  // labelled, with a typed record naming which limb of the basis was absent.
  "LABEL-BASIS-INCOMPLETE",
  // Model scorecard A16: an answer that a stand-in model (partly) wrote carries
  // a typed record, in plain words (A16c, carry 15). Its call_site_key and
  // transport outcome stay NULL — 0021/0025 refuse both on this mark — so the
  // role, seat, routes, cause and key live in the progress stream's switch
  // events and on the ledger rows, not here.
  "BACKUP-MODEL-USED",
  // Debate shape: every map fallback/fill and every extension carries its typed record (answer scope for the map, naming the served root's node in affectedNodeIds; node scope for the extensions, naming their node).
  "MAP_ANGLES_FALLBACK",
  "MAP_MERGE_FALLBACK",
  "MAP_CHOOSE_FALLBACK",
  "MAP_UNAVAILABLE_TODAYS_OPENING",
  "ANSWERS_FILLED",
  "CHOOSE_QUOTA_FILLED",
  "MAP_CHECK_UNAVAILABLE",
  "MAP_ANSWER_REPLACED",
  "MAP_ANSWER_DROPPED",
  "MAP_ANSWER_KEPT_UNCHECKED",
  "PANEL-CLOSE-CALL-EXTENDED",
  "SCRUTINY-EXTENDED",
  // Engine 2 (INTERFACE §13): each verdict mark names the served root in its record; the reduced-weight mark names its
  // point and the cannot-assess review behind it.
  "VERDICT-JUDGE-MISSING",
  "VERDICT-JUDGES-UNAVAILABLE",
  "VERDICT-VOTES-IGNORED",
  "UNASSESSED-AT-REDUCED-WEIGHT"
] as const);

/** DR-161: required typed records and answer marks are a two-way contract. */
export function assertRequiredConditionMarkRecords(
  conditionMarks: readonly string[],
  records: readonly PersistableConditionMarkRecord[]
): void {
  for (const mark of REQUIRED_CONDITION_MARK_RECORDS) {
    if (conditionMarks.includes(mark) && !records.some((record) => record.mark === mark)) {
      throw new TypedDomainError("CONDITION_MARK_RECORD_REQUIRED", `${mark} has no typed persistence record`);
    }
  }
  const orphan = records.find((record) => !conditionMarks.includes(record.mark));
  if (orphan !== undefined) {
    throw new TypedDomainError(
      "CONDITION_MARK_RECORD_WITHOUT_MARK",
      `${orphan.mark} has a typed persistence record but is absent from the served answer marks`
    );
  }
  for (const record of records) {
    // T6/J14: EXACTLY ONE unjudged reason — a transport outcome (the review
    // never landed) XOR a review outcome (it landed and could not judge).
    // Written as an XOR so the transport route keeps its existing requirement
    // rather than the second route turning it into an optional field.
    //
    // J14 ADDENDUM (1): and the review arm admits only `cannot-assess`. The
    // type already says so; this restates it as a runtime rule because the
    // record also arrives from untyped edges (a projected answer, a stored
    // row), and a reason that reached a judgement is not a reason at all.
    const namesOneUnjudgedReason = (record.terminalTransportOutcome == null)
      !== (record.reviewOutcome == null)
      && (record.reviewOutcome == null || record.reviewOutcome === "cannot-assess");
    if (record.mark === "HIDDEN-UNJUDGEABLE" && (
      record.callSiteKey == null || !namesOneUnjudgedReason
      || record.excludedFromServedNumber !== true
    )) {
      throw new TypedDomainError("HIDDEN_CONDITION_MARK_RECORD_INVALID", "Class H requires call site, exactly one unjudged reason, and served-number exclusion");
    }
    if (record.mark === "HIDDEN-LOW-SCORE" && (
      record.hiddenStrength == null || record.hiddenScoreThreshold == null
      || record.hiddenScoreThresholdSourceRef == null || record.excludedFromServedNumber !== false
    )) {
      throw new TypedDomainError("HIDDEN_CONDITION_MARK_RECORD_INVALID", "Class L requires strength, threshold provenance, and presentation-only status");
    }
    if (record.mark === "DERIVED-STANDING-UNREVIEWED" && (
      record.callSiteKey == null || !namesOneUnjudgedReason
      || record.excludedFromServedNumber !== false
      || record.judgedBasisCount == null || !Number.isInteger(record.judgedBasisCount)
      || record.judgedBasisCount < 1
    )) {
      throw new TypedDomainError(
        "DERIVED_STANDING_RECORD_INVALID",
        "Class D requires unjudged-review provenance, presentation inclusion, and a positive judged basis count"
      );
    }
    // Engine 2 (spec §4.2a rule 3): a point kept at a reduced weight because its review LANDED as cannot-assess. The
    // review arm only (its provenance is resolved from the ledger, `resolveTrueUnjudgedReasons`); no transport outcome,
    // no call site, nothing excluded from the served number and no derived-standing count: it is neither class H nor D.
    if (record.mark === "UNASSESSED-AT-REDUCED-WEIGHT" && (
      record.reviewOutcome !== "cannot-assess" || record.terminalTransportOutcome != null || record.callSiteKey != null
      || record.excludedFromServedNumber != null || record.judgedBasisCount != null
    )) {
      throw new TypedDomainError(
        "UNASSESSED_CONDITION_MARK_RECORD_INVALID",
        "A reduced-weight record names its cannot-assess review and nothing else"
      );
    }
    if (record.mark === "UNAUTHORED-BRANCH-HALTED" && (
      record.callSiteKey == null || record.plannedLegCount == null || record.terminalTransportOutcome == null
    )) {
      throw new TypedDomainError("HIDDEN_CONDITION_MARK_RECORD_INVALID", "Class N requires call site, planned leg count, and transport outcome");
    }
  }
}

/**
 * The provenance a class-H/class-D row carries for the reason it names. Null on
 * the transport arm, where the truth being reported is the ABSENCE of a review.
 */
export interface UnjudgedReasonProvenance {
  readonly reviewRef: string | null;
  readonly reviewNodeRef: string | null;
}

/**
 * T6 / S4-2 / J14 ADDENDUM — the disclosure reason must be TRUE, not merely
 * singular (codex r1 B1).
 *
 * `assertRequiredConditionMarkRecords` binds CARDINALITY: a class-H/class-D
 * record names exactly one reason, and the review arm names `cannot-assess`.
 * Neither that guard nor any CHECK constraint can see whether the reason is a
 * FACT, because the fact lives in another table. Two lies survived r2:
 *
 *   1. the review arm claiming `cannot-assess` for a node whose review said
 *      something else — or that has no review at all; and
 *   2. the transport arm claiming "the review never landed" for a node whose
 *      review is sitting in `ledger.node_review` (r2's own DDL probe asserted
 *      that row was ACCEPTED).
 *
 * This is the guard that closes both, by consulting the ledger. The caller does
 * not get to say WHICH review row it means: for the review arm the row is
 * looked up by `(runId, subjectRef)` — `ledger.node_review` is `UNIQUE
 * (node_id)`, so that is a function — and the resolved `node_review_id` is what
 * `ServeRepository.persist` stores, under a composite foreign key. A
 * mis-binding is therefore not merely refused, it is unspellable.
 *
 * WHAT ACTUALLY SERIALISES THIS (codex r2 N1): not the transaction. A
 * transaction alone would not stop a concurrent review INSERT landing between
 * this negative SELECT and the condition-mark INSERT — READ COMMITTED simply
 * would not see it. The exclusion comes from the exclusive per-run content
 * lease: `ServeRepository.persist` wraps its whole body in
 * `withRunContentLease(pool, [runId], …)`, and so does
 * `recordReviewWithMeasurements`, the ONLY production writer of
 * `ledger.node_review`. Both take the same `pg_advisory_lock` on that run, so
 * they cannot interleave at all. The transaction supplies ATOMICITY of the
 * marks with the answer; the lease supplies the MUTUAL EXCLUSION this guard
 * depends on. That is the floor J14's addendum (3) accepts in place of a
 * database trigger — and it holds only while the review writer keeps taking
 * the lease, which is why it is named here rather than left implicit.
 *
 * Marks outside class H/D carry no unjudged reason and are passed through
 * untouched — a HIDDEN-LOW-SCORE row names a threshold, not a review, and its
 * subject may perfectly well have a landed review.
 */
export async function resolveTrueUnjudgedReasons(
  source: Pool | PoolClient,
  runId: string,
  // MERGE (S06 x T6): widened from ConditionMarkRecord to the union `persist`
  // actually holds.
  //
  // CORRECTED in r4b (codex merge N1): an earlier version of this comment said
  // the resolver reads only `mark` and `subjectRef`. It reads FOUR fields —
  // `mark`, `subjectRef`, `reviewOutcome` and `terminalTransportOutcome` — and
  // the last two are exactly what select and validate T6's review-versus-
  // transport truth arm. Calling them irrelevant is the kind of note that lets a
  // later change to either one pass review unexamined.
  //
  // The widening is safe for a stronger reason than "few fields are read".
  // `PreservedConditionMarkRecord` is
  //   Omit<ConditionMarkRecord, "servedRootRule">
  //     & { servedRootRule: ServedRootRuleHistory | null }
  // so EVERY field has the same type and meaning in both arms; the ONLY
  // difference is `servedRootRule`, and this function never reads it. The body
  // is otherwise unchanged from integration 362299d1, so no T6 truth-binding
  // decision is weakened — the widening only stops the S06 catch-up path from
  // being unrepresentable at T6's call site.
  records: readonly PersistableConditionMarkRecord[]
): Promise<readonly UnjudgedReasonProvenance[]> {
  // Engine 2: the reduced-weight record names a landed cannot-assess review too, so its provenance is resolved the same way.
  const carriesUnjudgedReason = (record: PersistableConditionMarkRecord): boolean =>
    record.mark === "HIDDEN-UNJUDGEABLE" || record.mark === "DERIVED-STANDING-UNREVIEWED"
    || record.mark === "UNASSESSED-AT-REDUCED-WEIGHT";
  const subjects = [...new Set(records.filter(carriesUnjudgedReason).map((record) => record.subjectRef))];
  const landed = new Map<string, { readonly nodeReviewId: string; readonly outcome: string }>();
  if (subjects.length > 0) {
    const rows = await source.query<{ node_review_id: string; node_id: string; outcome: string }>(
      `SELECT node_review_id::text AS node_review_id, node_id::text AS node_id, outcome
         FROM ledger.node_review
        WHERE run_id = $1 AND node_id::text = ANY($2::text[])`,
      [runId, subjects]
    );
    for (const row of rows.rows) {
      landed.set(row.node_id, { nodeReviewId: row.node_review_id, outcome: row.outcome });
    }
  }
  return Object.freeze(records.map((record): UnjudgedReasonProvenance => {
    if (!carriesUnjudgedReason(record)) return Object.freeze({ reviewRef: null, reviewNodeRef: null });
    const review = landed.get(record.subjectRef);
    if (record.reviewOutcome != null) {
      // The arm says "the review landed and could not judge". The ledger must
      // hold that node's own review, and it must say exactly that.
      if (review === undefined || review.outcome !== record.reviewOutcome) {
        throw new TypedDomainError(
          "CONDITION_MARK_REVIEW_REASON_UNTRUE",
          `${record.mark} names review outcome ${record.reviewOutcome} for ${record.subjectRef}, `
          + `but the run's ledger holds ${review === undefined ? "no review" : review.outcome}`
        );
      }
      return Object.freeze({ reviewRef: review.nodeReviewId, reviewNodeRef: record.subjectRef });
    }
    if (record.terminalTransportOutcome != null && review !== undefined) {
      // The arm says "the review never landed". It did.
      throw new TypedDomainError(
        "CONDITION_MARK_TRANSPORT_REASON_UNTRUE",
        `${record.mark} names transport outcome ${record.terminalTransportOutcome} for ${record.subjectRef}, `
        + `but that node's review landed with outcome ${review.outcome}`
      );
    }
    return Object.freeze({ reviewRef: null, reviewNodeRef: null });
  }));
}

/**
 * V-6 (0069), fix round 1 / 5a: what an encrypted run's conformance record
 * stores in the clear. Not `[]` — an empty judgement list is a legitimate
 * plaintext value — but one segment no real record holds. It passes 0006's
 * shape CHECK, and it says conforms=false, so a reader that ever skipped
 * decryption would report FAIL, never PASS. 0069's guard pins the same value.
 */
const CONFORMANCE_SEGMENT_RESULTS_SENTINEL: readonly ConformanceJudgement[] = Object.freeze([
  Object.freeze({ segmentId: CONTENT_CIPHERTEXT_SENTINEL, state: "NOT_SAMPLED" as const, conforms: false })
]);

function isConformanceSentinel(stored: readonly ConformanceJudgement[] | null): boolean {
  return stored !== null && stored.length === 1 && stored[0]!.segmentId === CONTENT_CIPHERTEXT_SENTINEL;
}

/**
 * V-6 (0069): an encrypted run's conformance record stores the sentinel beside
 * an envelope sealed to its own id; a legacy row (NULL envelope) reads as
 * stored. A sentinel WITHOUT an envelope is sealed content that cannot be
 * opened, and is refused rather than served as a judgement.
 */
async function readConformanceSegmentResults(
  pool: Pool,
  runId: string,
  conformanceRecordId: string | null,
  envelope: CryptoEnvelope | null,
  stored: ConformanceJudgement[] | null
): Promise<ConformanceJudgement[] | null> {
  // `?? null`: a row read from a pre-0069 projection has no such column at all.
  if (conformanceRecordId === null || (envelope ?? null) === null) {
    if (isConformanceSentinel(stored)) {
      throw new TypedDomainError(
        "CONTENT_CIPHERTEXT_ENVELOPE_MISSING",
        "A sealed conformance record carries no envelope"
      );
    }
    return stored;
  }
  return (await decryptContentForRun<{ segmentResults: ConformanceJudgement[] }>(
    pool, runId, "serve.conformance_record", conformanceRecordId, envelope ?? null,
    { segmentResults: stored ?? [] }
  )).segmentResults;
}

/**
 * V-SEC-1 / FL-1 finding F3 (D26 open point (2)). `serve.answer` is the only
 * VERSIONED content carrier: its key is `(answer_id, answer_version)` and
 * DR-184 appends new versions under the SAME id. An owner ref of the id alone
 * therefore binds the envelope to a SET of rows rather than to a row, so one
 * version's ciphertext and attestation verify on any other version of the same
 * answer and are served as that version. Every other carrier is keyed by the id
 * its envelope is already bound to, which is why this table is the whole class.
 *
 * `migrations/0063_serve_answer_content_carrier.sql` derives the IDENTICAL
 * string in SQL (`row_json->>'answer_id' || ':' || row_json->>'answer_version'`)
 * inside `core.enforce_content_attestation_v2_serve_answer()`. The two
 * definitions move together or every INSERT is refused with
 * `CONTENT_ATTESTATION_INVALID`.
 */
function serveAnswerContentRef(answerId: string, answerVersion: number): string {
  return `${answerId}:${answerVersion}`;
}

/**
 * Final fix wave P4 (readAnswerIndex): the re-admission copies of the person's runs still waiting in line whose START
 * never committed — no supersession edge, no work item (0123's core.list_unstarted_readmissions, called once per such
 * waiting run, never per listed run). The waiting runs are chosen first (MATERIALIZED), so the definer function runs
 * only for the asker's own open waits: a run in line that has not started (core.run_wait_start) and that no re-admission
 * superseded. `$1`/`$2` are the asker's owner ref and legacy asker id, as in the queries that use it.
 */
const READMISSION_ORPHANS = `waiting_in_line AS MATERIALIZED (
           SELECT wait.run_id FROM core.run_wait AS wait
           WHERE core.run_is_owned_by(wait.run_id,$1,$2)
             AND NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = wait.run_id)
             AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS s WHERE s.old_run_id = wait.run_id)
         ), unstarted_readmission AS (
           SELECT listed.run_id
           FROM waiting_in_line
           CROSS JOIN LATERAL core.list_unstarted_readmissions(waiting_in_line.run_id) AS listed(run_id)
         )`;

/**
 * Final fix wave P4: the listed run is no re-admission orphan — not a copy recorded FAILED with
 * RUN_SETUP_FAILED:READMISSION (the waker's record, packages/battery recordSetupFailure), and not one of
 * READMISSION_ORPHANS. A clause on `run`, for the open-run list and the count (an orphan never has an answer).
 */
/**
 * V4 start step, Task 56h-port: the listed run is no report run, a run made only to carry its owner's report of a public debate (its depth_params name the
 * debate under PUBLIC_REPORT_CARRIER_MARK). No debate ever runs on it, so it would read as a debate waiting to start for ever; the report is on the public
 * page. A clause on `run`, for the open-run list and the count (a report run never has an answer).
 */
const NOT_A_REPORT_RUN = `AND NOT (run.depth_params ? '${PUBLIC_REPORT_CARRIER_MARK}')`;

const NOT_A_READMISSION_ORPHAN = `AND NOT EXISTS (
               SELECT 1 FROM core.work_item AS failed
               WHERE failed.run_id = run.run_id AND failed.state = 'FAILED'
                 AND failed.terminal_reason = 'RUN_SETUP_FAILED:READMISSION')
             AND NOT EXISTS (SELECT 1 FROM unstarted_readmission AS orphan WHERE orphan.run_id = run.run_id)`;

/** One debate's key, loaded under the lease the reader holds (prepareLeasedContentEncryptionForRuns). */
type LeasedRunCipher = Parameters<typeof decryptLeasedContentForRun>[0];

/** The stored answer row a list row is read from (ServeRepository.readAnswerIndex): one version of one served debate. */
type AnswerListHead = {
  answer_id: string;
  answer_version: number;
  run_id: string;
  question_line: string;
  run_content_ciphertext: CryptoEnvelope | null;
  composed_text_id: string | null;
  composed_content_ciphertext: CryptoEnvelope | null;
  segments: Answer["composed_text"] | null;
  serve_state: Answer["serve_state"];
  verdict_state: Answer["verdict_state"];
  relevant_as_of: Date;
  number_events: Array<{ status: "PRESENT" | "EVICTED"; reason: string | null; atSequence: number | string }>;
};

/** What the person's list says of one served debate: the fields of its page (Answer) a list row carries, and its models. */
type AnswerListRow = Pick<Answer, "answer_id" | "answer_version" | "run_ref" | "question_line" | "verdict_state" | "abstention"
  | "serve_state" | "staleness_state"> & { builds_on_previous: boolean; models: string[] };

/** The dig that wrote a row, and who paid for it where the row says so. */
type DigOfRow = Readonly<{ run: string; paidBy?: string | null }>;
/** What a stored version of the answer is judged by. */
type VersionOfPage = Pick<MainAnswerUpdateRead, "update_id" | "based_on_update_id" | "trigger_run_id" | "paid_by_owner_ref" | "recorded_at" | "content">;
/** One answer read's view of the author's own page (`#ownPageOf`). */
type OwnPageOfRead = Readonly<{
  read: () => Promise<OwnPageRead | null>;
  /** The run is a debate on a public page, or a dig that page shows. */
  onPublicTree: () => Promise<boolean>;
  /** Which of these digs' versions still being written are on the page. */
  cut: (digRunIds: readonly string[]) => Promise<(digRunId: string, at: string | null) => boolean>;
  /** Which rows of these lines, each one debate's whole, are on the page. */
  pathTexts: (lines: readonly (readonly PathLineEntry[])[]) => Promise<(entry: PathLineEntry) => boolean>;
  /**
   * Which of these versions of the answer, all the debate has, are on the page (`isVersionOnOwnPage`). `everCut` false: as if the page never stood still.
   * `holdsParts`: whether the structure and the notebook of one that is there may be read too: of one that stands there because the public page took it, only
   * when that page keeps them (`pageKeepsPartsOf`); a page that cannot be read keeps nothing.
   */
  versions: (rows: readonly VersionOfPage[], everCut?: false) => Promise<Readonly<{ onPage: (row: VersionOfPage) => boolean; holdsParts: (row: VersionOfPage) => Promise<boolean> }>>;
}>;

/**
 * What rows a public dig of the author's wrote say they were written on (`unshownReadBy`), by id in lower case: the site and the runner open them here alike, all
 * under the key of `runId`. One that does not open, its run's key gone too, says nothing (null), and is judged as a row from before the signs.
 */
export async function readUnshownReads(pool: Pool, runId: string, carrier: typeof MAIN_ANSWER_UPDATE_CARRIER | typeof PATH_UPDATE_CARRIER,
  rows: readonly Readonly<{ id: string; content: unknown }>[]): Promise<ReadonlyMap<string, UnshownRead>> {
  const sealed = rows.filter((row) => row.content !== null && row.content !== undefined);
  if (sealed.length === 0) return new Map();
  const run = runId.toLowerCase();
  try {
    return await withRunContentLease(pool, [run], async () => {
      const cipher = await prepareLeasedContentEncryptionForRun(pool, run);
      try {
        const read = new Map(sealed.map(({ id, content }) => {
          try {
            return [id.toLowerCase(), unshownReadBy(decryptLeasedContentForRun<unknown>(cipher, carrier, id, content as CryptoEnvelope, null))] as const;
          } catch {
            return [id.toLowerCase(), null] as const;
          }
        }));
        await cipher.assertLive();
        return read;
      } finally {
        await cipher.close();
      }
    });
  } catch (error) {
    if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return new Map();
    throw error;
  }
}

export class ServeRepository {
  readonly #liveness: LivenessRepository;
  readonly #memory: MemoryRepository;
  /**
   * Side-by-side spec §5 (plan C15): the release this reader is (the API's checked RELEASE_KEY). The answer read shows
   * the judges recount of another release's debate only under the rule this code implements (`judgesRecountApplies`).
   * Absent (the runner, the practice report, tests): every recount is shown, as before.
   */
  readonly #releaseKey: string | undefined;

  constructor(private readonly pool: Pool, options: Readonly<{ releaseKey?: string }> = {}) {
    this.#liveness = new LivenessRepository(pool);
    this.#memory = new MemoryRepository(pool);
    this.#releaseKey = options.releaseKey;
  }

  async recordMemoryQuestion(input: MemoryQuestionRegistration, ownership: RunOwnershipInput): Promise<void> {
    await this.#memory.recordQuestionAndMatch({
      key: {
        runId: input.runId,
        canonicalQuestionText: canonicalizeQuestionText(input.questionLine),
        callerScope: input.callerScope,
        askerScope: input.askerScope,
        settlementAct: null,
        questionType: null,
        declaredField: null,
        normalizedBinding: Object.freeze({}),
        frozenTerms: Object.freeze([]),
        frozenQuerySetHash: null,
        asOf: input.asOf,
        policyVersion: input.policyVersion,
        keyVersion: 1
      },
      decidedBy: "memory:database-predicate",
      ...(input.pullPolicy === undefined ? {} : { pullPolicy: input.pullPolicy }),
      ownership
    });
  }

  unlinkMemoryForAnswer(answerId: string, ownership: RunOwnershipInput, actorRef: string): Promise<{ readonly memoryLinkId: string } | null> {
    return this.#memory.unlinkForAnswer(answerId, ownership, actorRef);
  }

  async recordReplayEviction(servedNumberId: string): Promise<void> {
    const number = await this.pool.query<{
      run_id: string;
      answer_id: string;
      answer_version: number;
      number_ref: string;
      composed_text_id: string | null;
      content_ciphertext: CryptoEnvelope | null;
      segments: Array<{ segment_id: string; served_number_refs: string[] }> | null;
    }>(
      `SELECT answer.run_id, number.answer_id, number.answer_version, number.number_ref,
              composed.composed_text_id, composed.segments, composed.content_ciphertext
       FROM serve.served_number AS number
       JOIN serve.answer AS answer
         ON answer.answer_id = number.answer_id AND answer.answer_version = number.answer_version
       LEFT JOIN serve.composed_text AS composed ON composed.composed_text_id = answer.composed_text_id
       WHERE number.served_number_id = $1`,
      [servedNumberId]
    );
    const owner = number.rows[0];
    if (owner === undefined) {
      throw new TypedDomainError("SERVED_NUMBER_NOT_FOUND", `No served number ${servedNumberId} exists`);
    }
    await withRunContentLease(this.pool,[owner.run_id],async () => {
    const composedContent = owner.composed_text_id === null ? { segments: owner.segments ?? [] }
      : await decryptContentForRun<{ segments: Array<{ segment_id: string; served_number_refs: string[] }> }>(
        this.pool, owner.run_id, "serve.composed_text", owner.composed_text_id,
        owner.content_ciphertext, { segments: owner.segments ?? [] }
      );
    await withWriteTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO serve.served_number_event (served_number_id, status, reason, at_seq)
         VALUES ($1,'EVICTED','MISSING-NUMBER',$2)`,
        [servedNumberId, await allocateSequence(client)]
      );
      for (const segment of composedContent.segments) {
        if (!segment.served_number_refs.includes(owner.number_ref)) continue;
        await client.query(
          `INSERT INTO serve.segment_suppression (
             answer_id, answer_version, segment_id, evicted_number_ref, at_seq
           ) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (answer_id, answer_version, segment_id, evicted_number_ref) DO NOTHING`,
          [owner.answer_id, owner.answer_version, segment.segment_id, owner.number_ref, await allocateSequence(client)]
        );
      }
    });
    });
  }

  async persist(input: PersistServeInput): Promise<{ readonly answerId: string; readonly answerVersion: number; readonly servedNumberId: string | null }> {
    if (input.result.terminal === "BLOCKED") {
      throw new TypedDomainError(
        "BLOCKED_TERMINAL_RETIRED",
        "DR-130 routes pre-compose blocking gates to COMPONENTS_ONLY with DEFECT"
      );
    }
    if (input.supersedes === undefined
      && input.compositionRawArtifactRef === null && compositionEvidenceRequired(input.result)) {
      throw new TypedDomainError(
        "MISSING_COMPOSITION_ARTIFACT",
        "Only a pre-composition terminal may omit composition evidence"
      );
    }
    if (input.supersedes === undefined && input.compositionRawArtifactRef === null && (
      input.compositionAttempt !== 0
      || input.segments.length !== 0
      || input.conformanceRawArtifactRefs.length !== 0
      || input.result.conformance.length !== 0
    )) {
      throw new TypedDomainError(
        "INCONSISTENT_PRE_COMPOSITION_EVIDENCE",
        "A pre-composition terminal cannot carry composition or conformance evidence"
      );
    }
    if (input.compositionRawArtifactRef !== null && input.compositionAttempt < 1) {
      throw new TypedDomainError("INVALID_COMPOSITION_ATTEMPT", "A composition artifact requires a positive attempt number");
    }
    const conditionMarkRecords = input.conditionMarkRecords ?? [];
    assertRequiredConditionMarkRecords(input.result.conditionMarks, conditionMarkRecords);
    // T10 / codex r1 B3 — the read vocabulary is wider than the write one, and
    // this is where the difference is enforced. A SUPERSEDING version may carry
    // a retired rule forward, because the version it describes really was
    // selected under it. A FRESH answer may not: there is no history to carry,
    // so a retired value there could only be a relabelling or a fabrication.
    if (input.supersedes === undefined) {
      const retired = conditionMarkRecords.find((record) => isRetiredServedRootRule(record.servedRootRule));
      if (retired !== undefined) {
        throw new TypedDomainError(
          "RETIRED_SERVED_ROOT_RULE_NOT_WRITABLE",
          `${retired.mark} records the retired served-root rule "${retired.servedRootRule}" on a fresh answer; retired rules are readable history, never a new selection's rule`
        );
      }
    }
    if (conditionMarkRecords.some((record) =>
      record.subjectRef.trim() === "" || record.reason.trim() === "" || record.affectedNodeIds.length === 0
    )) {
      throw new TypedDomainError("CONDITION_MARK_AFFECTED_NODES_REQUIRED", "Every S09 mark must inspect affected nodes");
    }
    return withRunContentLease(this.pool,[input.runId],async () => {
    // DR-184's superseding path never re-derives: the prior answer's verdict
    // projection is carried forward below, so it needs no label basis.
    const verdict = deriveHonestVerdict({
      usableBasis: input.supersedes === undefined
        && input.servedNumber !== null
        && (input.result.terminal === "SERVED" || input.result.terminal === "DOWNGRADED"),
      reasonRef: `serve-gate:${input.result.gateTrace.at(-1) ?? input.result.terminal}`,
      judgesDerivation: input.judgesDerivation ?? null
    });
    // The mark and the label are ONE decision. A derivation that says the basis
    // was incomplete while the answer's marks stay silent is the facsimile shape
    // this record exists to prevent, so it stops loudly instead of persisting.
    if (verdict.derivation !== null) {
      const declared = input.result.conditionMarks.includes(LABEL_BASIS_INCOMPLETE_MARK);
      if (declared !== (verdict.derivation.marks.length > 0)) {
        throw new TypedDomainError(
          "LABEL_BASIS_DISCLOSURE_MISMATCH",
          `The derived label basis ${verdict.derivation.marks.length > 0 ? "IS" : "is NOT"} incomplete, but the answer's condition marks say otherwise`
        );
      }
    }
    const factBundleId = randomUUID();
    const factContent = await encryptAttestedContentForRun(
      this.pool, input.runId, "serve.fact_bundle", factBundleId,
      { facts: input.factBundle.facts, residualObjections: input.factBundle.residualObjections }
    );
    const nextComposedTextId = randomUUID();
    const storedSegments = input.segments.map((segment) => ({
      segment_id: segment.segmentId,
      text: segment.text,
      load_bearing: segment.loadBearing,
      served_number_refs: segment.servedNumberRefs
    }));
    const composedContent = input.supersedes !== undefined || input.compositionRawArtifactRef === null
      ? null
      : await encryptAttestedContentForRun(
        this.pool, input.runId, "serve.composed_text", nextComposedTextId,
        { segments: storedSegments }
      );
    const answerId = input.supersedes?.answerId ?? randomUUID();
    // F3, D26's leased-cipher pattern. The answer's envelope is sealed under
    // (answer_id, answer_version), and the version is only resolved INSIDE the
    // write transaction — the superseding path reads the prior row there. So the
    // run's cipher is PREPARED here, outside the transaction, borrowing the
    // content lease `persist` already holds, and the sealing itself is a
    // synchronous, database-free call inside it. Preparing inside the
    // transaction instead would issue a pool-level query while it is open,
    // which the S6 suite of record forbids outright
    // (tests/integration/s6-content-encryption-database.test.ts:5154,
    // `expect(nestedPoolQueries).toEqual([])`). The `contentCipherFor` guard
    // keeps `encryptAttestedContentForRun`'s exact contract: with no key store
    // configured the carrier is skipped rather than raising.
    const answerCipher = contentCipherFor(this.pool) === undefined
      ? null
      : await prepareLeasedContentEncryptionForRun(this.pool, input.runId);
    try {
    return await withWriteTransaction(this.pool, async (client) => {
      const prior = input.supersedes === undefined ? null : await client.query<{
        answer_id: string;
        answer_version: number;
        run_id: string;
        work_item_id: string;
        composed_text_id: string | null;
        conformance_record_id: string | null;
        serve_state: "COMPOSED" | "RECOMPOSED_ONCE" | "COMPONENTS_ONLY";
        // B4 Minor 2 (R2b final wave P2): the contract's closed list, so a fifth state cannot be missed here.
        verdict_state: VerdictState | null;
        verdict_unavailable: { readonly reason_ref: string } | null;
      }>(
        `SELECT answer_id, answer_version, run_id, work_item_id,
                composed_text_id, conformance_record_id, serve_state,
                verdict_state, verdict_unavailable
         FROM serve.answer
         WHERE answer_id=$1
         ORDER BY answer_version DESC
         LIMIT 1`,
        [input.supersedes?.answerId]
      );
      const priorAnswer = prior?.rows[0];
      if (input.supersedes !== undefined && priorAnswer === undefined) {
        throw new TypedDomainError("SUPERSEDED_ANSWER_NOT_FOUND", input.supersedes.answerId);
      }
      if (priorAnswer !== undefined && (
        priorAnswer.run_id !== input.runId || priorAnswer.work_item_id !== input.workItemId
      )) {
        throw new TypedDomainError("SUPERSEDED_ANSWER_IDENTITY_MISMATCH", input.supersedes!.answerId);
      }
      const answerVersion = priorAnswer === undefined
        ? input.factBundleVersion
        : priorAnswer.answer_version + 1;
      // F3: the version is known only here, so the envelope is sealed here —
      // synchronously, against the cipher prepared before the transaction. The
      // two sibling carriers stay outside it: neither is versioned.
      const answerContent = answerCipher === null ? null : encryptAttestedLeasedContentForRun(
        answerCipher, "serve.answer",
        serveAnswerContentRef(answerId, answerVersion),
        { answerForm: input.result.answerForm }
      );
      const facts = await client.query<{ fact_bundle_id: string }>(
        `INSERT INTO serve.fact_bundle (
          fact_bundle_id,run_id,facts,residual_objections,content_hash,
          content_hash_version,version,content_ciphertext,content_attestation
        ) VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8::jsonb,$9) RETURNING fact_bundle_id`,
        [
          factBundleId, input.runId,
          JSON.stringify(factContent === null ? input.factBundle.facts : []),
          JSON.stringify(factContent === null ? input.factBundle.residualObjections : []),
          factContent === null ? input.factBundleContentHash : null,
          factContent === null ? 1 : 2,
          answerVersion,
          factContent === null ? null : JSON.stringify(factContent.envelope),factContent?.attestation ?? null
        ]
      );
      const storedFactBundleId = facts.rows[0]!.fact_bundle_id;
      const composed = priorAnswer !== undefined || input.compositionRawArtifactRef === null ? null : await client.query<{ composed_text_id: string }>(
        `INSERT INTO serve.composed_text (
          composed_text_id,fact_bundle_id,segments,raw_artifact_ref,attempt,content_ciphertext,content_attestation
        ) VALUES ($1,$2,$3::jsonb,$4,$5,$6::jsonb,$7) RETURNING composed_text_id`,
        [nextComposedTextId, storedFactBundleId,
        JSON.stringify(composedContent === null ? storedSegments : []),
        input.compositionRawArtifactRef, input.compositionAttempt,
        composedContent === null ? null : JSON.stringify(composedContent.envelope),composedContent?.attestation ?? null]
      );
      const composedTextId = priorAnswer?.composed_text_id ?? composed?.rows[0]!.composed_text_id ?? null;
      // V-6 (0069): the conformance record is a carrier. Its id is minted here
      // so the envelope can be sealed to it, synchronously, against the cipher
      // prepared before this transaction (the same D26 pattern as the answer).
      const nextConformanceRecordId = randomUUID();
      const conformanceContent = priorAnswer !== undefined || composedTextId === null
        || answerCipher === null
        ? null
        : encryptAttestedLeasedContentForRun(
          answerCipher, "serve.conformance_record", nextConformanceRecordId,
          { segmentResults: input.result.conformance }
        );
      const conformance = priorAnswer !== undefined || composedTextId === null ? null : await client.query<{ conformance_record_id: string }>(
        `INSERT INTO serve.conformance_record (
          conformance_record_id, composed_text_id, segment_results, coverage_mode,
          raw_artifact_refs, sealed_at_seq, content_ciphertext, content_attestation
        ) VALUES ($1,$2,$3::jsonb,$4,$5::jsonb,$6,$7::jsonb,$8)
        RETURNING conformance_record_id`,
        [
          nextConformanceRecordId,
          composedTextId,
          JSON.stringify(conformanceContent === null
            ? input.result.conformance
            : CONFORMANCE_SEGMENT_RESULTS_SENTINEL),
          input.result.coverageMode,
          JSON.stringify(input.conformanceRawArtifactRefs),
          await allocateSequence(client),
          conformanceContent === null ? null : JSON.stringify(conformanceContent.envelope),
          conformanceContent?.attestation ?? null
        ]
      );
      const serveState = priorAnswer?.serve_state ?? (input.result.terminal === "COMPONENTS_ONLY"
        ? "COMPONENTS_ONLY"
        : input.compositionAttempt > 1 ? "RECOMPOSED_ONCE" : "COMPOSED");
      const servedNumberEventAtSeq = input.servedNumber === null ? null : await allocateSequence(client);
      const answerSealedAtSeq = await allocateSequence(client);
      const conformanceRecordId = priorAnswer?.conformance_record_id
        ?? conformance?.rows[0]!.conformance_record_id ?? null;
      const answer = await client.query<{ answer_id: string }>(
        `INSERT INTO serve.answer (
          answer_id, answer_version, run_id, work_item_id, terminal, serve_state, verdict_state,
          answer_form, condition_marks, fact_bundle_id, composed_text_id,
          conformance_record_id, sealed_at_seq, confidence_band, band_ceiling,
          reversal_point, builds_on_previous, badges, verdict_unavailable, memory_disclosure,
          content_ciphertext, content_attestation
        ) VALUES (COALESCE($1::uuid,gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15::jsonb,$16,$17::jsonb,$18::jsonb,$19::jsonb,$20::jsonb,$21::jsonb,$22)
        RETURNING answer_id`,
        [
          answerId,
          answerVersion,
          input.runId,
          input.workItemId,
          input.result.terminal,
          serveState,
          priorAnswer === undefined ? verdict.verdictState : priorAnswer.verdict_state,
          JSON.stringify(answerContent === null ? input.result.answerForm : CONTENT_JSON_SENTINEL),
          JSON.stringify(input.result.conditionMarks),
          storedFactBundleId,
          composedTextId,
          conformanceRecordId,
          answerSealedAtSeq,
          input.result.confidenceBand,
          input.result.bandCeiling === null ? null : JSON.stringify({
            label: input.result.bandCeiling.label,
            basis: input.result.bandCeiling.basis,
            register_row_key: input.result.bandCeiling.registerRowKey,
            register_version: input.result.bandCeiling.registerVersion,
            source_ref: input.result.bandCeiling.sourceRef,
            lift_path: input.result.bandCeiling.liftPath
          }),
          // A plain text column: the null character is refused there, and an AI's summary may hold one.
          wellFormedText(input.result.projections.reversalPoint),
          JSON.stringify({
            value: input.result.projections.buildsOnPrevious.value,
            answer_ref: input.result.projections.buildsOnPrevious.answerRef
          }),
          JSON.stringify(input.factBundle.badges),
          priorAnswer !== undefined
            ? priorAnswer.verdict_unavailable === null
              ? null
              : JSON.stringify(priorAnswer.verdict_unavailable)
            : verdict.unavailable === null
            ? null
            : JSON.stringify({ reason_ref: verdict.unavailable.reasonRef }),
          input.result.projections.memoryDisclosure === null
            ? null
            : JSON.stringify(input.result.projections.memoryDisclosure),
          answerContent === null ? null : JSON.stringify(answerContent.envelope),
          answerContent?.attestation ?? null
        ]
      );
      if (input.synthesisCheckRequest === true) {
        await client.query("SAVEPOINT synthesis_check_request");
        try {
          await client.query(
            `INSERT INTO serve.synthesis_check_request(request_id,run_id,answer_id,answer_version)
             VALUES (gen_random_uuid(),$1,$2,$3)
             ON CONFLICT (answer_id,answer_version) DO NOTHING`,
            [input.runId, answer.rows[0]!.answer_id, answerVersion]
          );
          await client.query("RELEASE SAVEPOINT synthesis_check_request");
        } catch (error) {
          await client.query("ROLLBACK TO SAVEPOINT synthesis_check_request");
          await client.query("RELEASE SAVEPOINT synthesis_check_request");
          console.error(JSON.stringify({
            event: "synthesis_check_request_failed",
            answer_id: answer.rows[0]!.answer_id,
            answer_version: answerVersion,
            code: error !== null && typeof error === "object" && "code" in error
              ? String(error.code) : "UNEXPECTED"
          }));
        }
      }
      // T9 / J25 + J29 (+ ADDENDUM) — the loop-round records become DURABLE
      // here, inside the answer's own write transaction.
      //
      // NO REQUEST BODY. The frozen SPEC asks for recorded-request ASSERTIONS
      // and loop-round RECORDS; it never asks for the request to be persisted.
      // The carrier I kept for the verbatim-objection claim could not prove it
      // anyway: the SAME in-memory object feeds the provider packet and the row,
      // so the row showed the object existed, never that it was the request AS
      // SENT. It is gone, and with it the encryption machinery it needed.
      //
      // What remains is structural facts and TYPED PRODUCER-BOUND REFERENCES.
      for (const round of input.result.loopRounds ?? []) {
        // codex r3 B2: "same run" is not a producer binding. Each reference is
        // resolved through the LEDGER ENTRY that recorded it — this run, this
        // work item, a successful MODEL_CALL, at the EXPECTED call site — so an
        // unrelated judge artifact from the same run can no longer stand in.
        // codex r4 B1 — ROLE IS A PREDICATE. Each reference is bound to the
        // call site its ROLE must have occupied, derived HERE from the typed
        // role, the round's own synthesizer stage and its round number through
        // the ONE builder the runner records with. Before this, `role` reached
        // only the error text: the supplied key was checked for a `:<round>`
        // suffix and then handed to the ledger as given, so a real
        // `COMPOSER:SYNTHESIZER:INITIAL:1` artifact offered as the verdict
        // passed both checks and a synthesizer response committed as the
        // evaluator verdict. No stored round column is needed for this — every
        // input is already in the round record.
        for (const bound of [
          {
            ref: round.candidateRef,
            callSiteKey: round.candidateCallSiteKey,
            role: "SYNTHESIZER" as const,
            expected: acceptedSynthesisCallSiteKeys({
              role: "SYNTHESIZER",
              stage: round.synthesizerRequest.stage,
              round: round.round
            })
          },
          {
            ref: round.verdictRef,
            callSiteKey: round.verdictCallSiteKey,
            role: "EVALUATOR" as const,
            expected: acceptedSynthesisCallSiteKeys({ role: "EVALUATOR", round: round.round })
          }
        ]) {
          // EQUALITY with one of the round's own keys, not a suffix. This
          // subsumes the round check it replaces — the round is part of every
          // derived key — and it is what refuses a real artifact recorded under
          // the other role's call site. A15: a seat marker is admitted, a
          // different role or round never is.
          if (!bound.expected.includes(bound.callSiteKey)) {
            throw new TypedDomainError(
              "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED",
              `Round ${String(round.round)}'s ${bound.role} call site ${bound.callSiteKey} is not this round's ${bound.role} call site ${bound.expected[0]!} or its seat forms`
            );
          }
          // A structure-repaired writer or checker reply keeps the artifact of the try the repair copied (the call's last
          // at its key), whose row stays FAILED while the repair model's OK row sits at REPAIR:STRUCTURE:<this key>. That
          // pair is this call site's answer too (`structureRepairAnsweredSql`); a FAILED row without its repair, another
          // key's artifact or another run's is refused as before.
          const producer = await client.query<{ raw_artifact_ref: string }>(
            `SELECT entry.raw_artifact_ref::text
               FROM ledger.ledger_entry AS entry
               JOIN ledger.raw_artifact AS artifact
                 ON artifact.raw_artifact_id = entry.raw_artifact_ref
                AND artifact.run_id = entry.run_id
              WHERE entry.run_id=$1 AND entry.subject_item_id=$2
                AND entry.action_kind='MODEL_CALL' AND (entry.outcome='OK' OR ${structureRepairAnsweredSql("entry")})
                AND entry.call_site_key=$3 AND entry.raw_artifact_ref=$4::uuid`,
            [input.runId, input.workItemId, bound.callSiteKey, bound.ref]
          );
          if (producer.rows.length !== 1) {
            throw new TypedDomainError(
              "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED",
              `Round ${String(round.round)}'s ${bound.role} reference ${bound.ref} is not the artifact this run recorded at ${bound.callSiteKey}`
            );
          }
        }
        await client.query(
          `INSERT INTO serve.synthesis_round (
             answer_id, answer_version, run_id, round, synthesizer_stage,
             candidate_artifact_ref, candidate_call_site_key,
             evaluator_artifact_ref, evaluator_call_site_key,
             evaluator_satisfied, sealed_at_seq
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            answer.rows[0]!.answer_id,
            answerVersion,
            input.runId,
            round.round,
            round.synthesizerRequest.stage,
            round.candidateRef,
            round.candidateCallSiteKey,
            round.verdictRef,
            round.verdictCallSiteKey,
            round.verdict.satisfied,
            await allocateSequence(client)
          ]
        );
      }
      // T6 / J14 ADDENDUM — the reason each class-H/class-D record names is
      // checked against the ledger HERE. Two mechanisms do two different jobs,
      // and the transaction is NOT the one that excludes a concurrent review:
      // it makes this check atomic with the answer version, so a later failure
      // rolls the whole version back. What stops a review INSERT landing
      // between the negative SELECT and the condition-mark INSERT is the shared
      // per-run content lease — `ServeRepository.persist` takes it above, and
      // `recordReviewWithMeasurements`, the review writer, takes the same one.
      // The mutual-exclusion note on `resolveTrueUnjudgedReasons` carries the
      // full argument and the condition under which it expires.
      // The review arm's provenance is RESOLVED rather than accepted: what goes
      // into `review_ref` is the row the ledger actually holds.
      const unjudgedProvenance = await resolveTrueUnjudgedReasons(client, input.runId, conditionMarkRecords);
      for (const [recordIndex, record] of conditionMarkRecords.entries()) {
        const provenance = unjudgedProvenance[recordIndex]!;
        const mark = await client.query<{ condition_mark_id: string }>(
          `INSERT INTO serve.condition_mark (
             answer_id, answer_version, mark, scope, subject_ref, reason, lift_path, served_root_rule,
             call_site_key, planned_leg_count, terminal_transport_outcome, review_outcome,
             review_ref, review_node_ref, hidden_strength,
             hidden_score_threshold, hidden_score_threshold_source_ref, excluded_from_served_number,
             judged_basis_count, at_seq
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
           RETURNING condition_mark_id`,
          [
            answer.rows[0]!.answer_id,
            answerVersion,
            record.mark,
            record.scope,
            record.subjectRef,
            record.reason,
            record.liftPath,
            record.servedRootRule,
            record.callSiteKey ?? null,
            record.plannedLegCount ?? null,
            record.terminalTransportOutcome ?? null,
            record.reviewOutcome ?? null,
            provenance.reviewRef,
            provenance.reviewNodeRef,
            record.hiddenStrength ?? null,
            record.hiddenScoreThreshold ?? null,
            record.hiddenScoreThresholdSourceRef ?? null,
            record.excludedFromServedNumber ?? null,
            record.judgedBasisCount ?? null,
            await allocateSequence(client)
          ]
        );
        for (const nodeId of record.affectedNodeIds) {
          await client.query(
            `INSERT INTO serve.condition_mark_node (condition_mark_id, node_id)
             VALUES ($1,$2)`,
            [mark.rows[0]!.condition_mark_id, nodeId]
          );
        }
      }
      const servedNumber = input.servedNumber === null ? null : await client.query<{ served_number_id: string }>(
        `INSERT INTO serve.served_number (
          run_id, value, number_kind, source_ref, producer,
          replay_handle, provenance_ref, answer_id, answer_version, number_ref
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING served_number_id`,
        [
          input.runId,
          input.servedNumber.value,
          input.servedNumber.numberKind,
          input.servedNumber.sourceRef,
          input.servedNumber.producer,
          input.servedNumber.replayHandle,
          input.servedNumber.propagationRunId,
          answer.rows[0]!.answer_id,
          answerVersion,
          input.servedNumber.numberRef
        ]
      );
      if (servedNumber !== null) await client.query(
        `INSERT INTO serve.served_number_event (served_number_id, status, reason, at_seq)
         VALUES ($1,'PRESENT',NULL,$2)`,
        [servedNumber.rows[0]!.served_number_id, servedNumberEventAtSeq]
      );
      if (priorAnswer === undefined) {
        await client.query(
          `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
           VALUES ($1,$2,'TERMINAL',$3::jsonb)`,
          [input.runId, await allocateSequence(client), JSON.stringify(input.result.terminal)]
        );
      }
      return {
        answerId: answer.rows[0]!.answer_id,
        answerVersion,
        servedNumberId: servedNumber?.rows[0]!.served_number_id ?? null
      };
    });
    } finally {
      // Closes the prepared cipher; the lease itself is BORROWED from the
      // enclosing withRunContentLease, so this does not release it.
      await answerCipher?.close();
    }
    });
  }

  async readReviewCatchUpDisclosedNodeIds(
    answerId: string,
    answerVersion: number
  ): Promise<readonly string[]> {
    const result = await this.pool.query<{ node_id: string }>(
      `SELECT DISTINCT link.node_id::text
       FROM serve.condition_mark AS mark
       JOIN serve.condition_mark_node AS link ON link.condition_mark_id=mark.condition_mark_id
       WHERE mark.answer_id=$1 AND mark.answer_version=$2
         AND mark.mark IN ('HIDDEN-UNJUDGEABLE','DERIVED-STANDING-UNREVIEWED')
       ORDER BY link.node_id::text`,
      [answerId, answerVersion]
    );
    return Object.freeze(result.rows.map((row) => row.node_id));
  }

  /**
   * T9 / J25 — read the persisted loop-round records for one sealed answer
   * version, in round order.
   *
   * This exists so the DoD's round assertions can be made where a READER
   * stands, on the far side of the write. A test that inspects the array
   * `runServeGateChain` just returned proves the function returned it and
   * nothing more; this method is what lets the same claim be made about the
   * record.
   */
  /**
   * T9 / J25 + J29 — read the persisted loop-round records for one sealed answer
   * version, in round order.
   *
   * OWNERSHIP AND LEASE, like every other content reader. codex r2 B1: the first
   * version took only `(answerId, answerVersion)` and returned plaintext, so any
   * caller holding another answer's UUID could pull its whole transcript, and no
   * lease guarded the decrypt. It now normalizes ownership exactly as
   * `readAnswerProjection` does, reads under the run's content lease, and
   * decrypts the one carrier this table holds.
   *
   * The candidate statement, the evaluator request and the verdict are NOT read
   * from here — they are not stored here. Each round hands back the two typed
   * artifact keys so a caller resolves them through `ledger.raw_artifact`.
   */
  async readSynthesisRounds(
    answerId: string,
    ownership: RunOwnershipInput,
    answerVersion: number
  ): Promise<readonly PersistedSynthesisRound[]> {
    const access = normalizeRunOwnership(ownership);
    const rows = await this.pool.query<{
      run_id: string;
      round: number;
      synthesizer_stage: "INITIAL" | "RETRY";
      candidate_artifact_ref: string;
      candidate_call_site_key: string;
      evaluator_artifact_ref: string;
      evaluator_call_site_key: string;
      evaluator_satisfied: boolean;
    }>(
      `SELECT synthesis_round.run_id::text, synthesis_round.round,
              synthesis_round.synthesizer_stage,
              synthesis_round.candidate_artifact_ref::text, synthesis_round.candidate_call_site_key,
              synthesis_round.evaluator_artifact_ref::text, synthesis_round.evaluator_call_site_key,
              synthesis_round.evaluator_satisfied
         FROM serve.synthesis_round AS synthesis_round
         JOIN serve.answer AS answer
           ON answer.answer_id = synthesis_round.answer_id
          AND answer.answer_version = synthesis_round.answer_version
         JOIN core.run AS run ON run.run_id = answer.run_id
        WHERE synthesis_round.answer_id=$1 AND synthesis_round.answer_version=$2
          AND core.run_is_owned_by(run.run_id,$3,$4)
        ORDER BY synthesis_round.round`,
      [answerId, answerVersion, access.ownerRef, access.legacyAskerId]
    );
    if (rows.rows.length === 0) return Object.freeze([]);
    // The lease is kept even though this table now holds no content: the rows
    // point AT content carriers, and a reader that resolves them must not race
    // an erasure that is shredding the run's key underneath it.
    return withRunContentLease(this.pool, [rows.rows[0]!.run_id], async () => Object.freeze(
      rows.rows.map((row) => Object.freeze({
        round: Number(row.round),
        synthesizerStage: row.synthesizer_stage,
        candidateArtifactRef: row.candidate_artifact_ref,
        candidateCallSiteKey: row.candidate_call_site_key,
        evaluatorArtifactRef: row.evaluator_artifact_ref,
        evaluatorCallSiteKey: row.evaluator_call_site_key,
        evaluatorSatisfied: row.evaluator_satisfied
      }))
    ));
  }

  async readReviewCatchUpSource(runId: string): Promise<ReviewCatchUpSource> {
    return this.#memory.withDisclosureContentLease([runId],async () => {
    const head = await this.pool.query<{
      effective_asker_id: string;
      owner_ref: string | null;
      legacy_asker_id: string | null;
      answer_id: string;
      answer_version: number;
      work_item_id: string;
      fact_bundle_id: string;
      facts: string[];
      residual_objections: string[];
      facts_content_ciphertext: CryptoEnvelope | null;
      content_hash: string;
      fact_bundle_version: number;
      badges: string[];
      condition_marks: string[];
      reversal_point: string;
      builds_on_previous: FactBundle["buildsOnPrevious"];
      memory_disclosure: MemoryDisclosure | null;
      node_id: string | null;
      number_ref: string | null;
      value: number | null;
      number_kind: string | null;
      source_ref: string | null;
      producer: string | null;
      replay_handle: string | null;
      propagation_run_id: string | null;
    }>(
      `SELECT CASE WHEN latest_owner.owner_ref IS NULL
                THEN run.asker_id ELSE 'owner:' || latest_owner.owner_ref::text
              END AS effective_asker_id,
              latest_owner.owner_ref,
              CASE WHEN latest_owner.owner_ref IS NULL THEN run.asker_id ELSE NULL END AS legacy_asker_id,
              answer.answer_id::text, answer.answer_version,
              answer.work_item_id::text, facts.fact_bundle_id, facts.facts,
              facts.residual_objections, facts.content_ciphertext AS facts_content_ciphertext,
              facts.content_hash, facts.version AS fact_bundle_version,
              answer.badges, answer.condition_marks, answer.reversal_point,
              answer.builds_on_previous, answer.memory_disclosure,
              node.node_id::text, number.number_ref, number.value,
              number.number_kind, number.source_ref, number.producer, number.replay_handle,
              number.provenance_ref::text AS propagation_run_id
       FROM serve.answer AS answer
       JOIN core.run AS run ON run.run_id=answer.run_id
       LEFT JOIN LATERAL (
         SELECT event.owner_ref
         FROM core.run_ownership_event AS event
         WHERE event.run_id=run.run_id
         ORDER BY event.at_seq DESC LIMIT 1
       ) AS latest_owner ON true
       JOIN serve.fact_bundle AS facts ON facts.fact_bundle_id=answer.fact_bundle_id
       LEFT JOIN serve.served_number AS number
         ON number.answer_id=answer.answer_id AND number.answer_version=answer.answer_version
       LEFT JOIN core.node AS node
         ON node.run_id=answer.run_id AND node.provenance_ref::text=number.source_ref
        AND node.generation_status <> 'stale'
       WHERE answer.run_id=$1
       ORDER BY answer.answer_version DESC
       LIMIT 1`,
      [runId]
    );
    const row = head.rows[0];
    if (row === undefined) throw new TypedDomainError("CATCH_UP_ANSWER_NOT_FOUND", runId);
    const factContent = await decryptContentForRun<{
      facts: string[];
      residualObjections: string[];
    }>(
      this.pool, runId, "serve.fact_bundle", row.fact_bundle_id,
      row.facts_content_ciphertext,
      { facts: row.facts, residualObjections: row.residual_objections }
    );
    const ownership = row.owner_ref === null
      ? Object.freeze({ ownerRef: null, legacyAskerId: row.legacy_asker_id })
      : Object.freeze({ ownerRef: row.owner_ref, legacyAskerId: null });
    const answer = await this.readAnswerProjection(row.answer_id, ownership, Number(row.answer_version));
    if (answer === null) throw new TypedDomainError("CATCH_UP_ANSWER_NOT_FOUND", runId);
    return Object.freeze({
      askerId: row.effective_asker_id,
      answerId: row.answer_id,
      answerVersion: Number(row.answer_version),
      workItemId: row.work_item_id,
      answer,
      factBundle: Object.freeze({
        facts: Object.freeze([...factContent.facts]),
        residualObjections: Object.freeze([...factContent.residualObjections]),
        badges: Object.freeze([...row.badges]),
        conditionMarks: Object.freeze([...row.condition_marks]),
        reversalPoint: row.reversal_point,
        buildsOnPrevious: Object.freeze({ ...row.builds_on_previous }),
        memoryDisclosure: row.memory_disclosure
      }),
      factBundleContentHash: row.content_hash,
      factBundleVersion: Number(row.fact_bundle_version),
      servedNumber: row.value === null || row.node_id === null ? null : Object.freeze({
        nodeId: row.node_id,
        numberRef: row.number_ref!,
        value: Number(row.value),
        numberKind: row.number_kind!,
        sourceRef: row.source_ref!,
        producer: row.producer!,
        replayHandle: row.replay_handle!,
        propagationRunId: row.propagation_run_id!
      })
    });
    });
  }

  async readAnswerProjection(answerId: string, ownership: RunOwnershipInput, version?: number): Promise<Answer | null> {
    const access = normalizeRunOwnership(ownership);
    const answer = await this.pool.query<{
      answer_id: string;
      answer_version: number;
      run_id: string;
      /** Side-by-side spec §1 (migration 0123): the release that ran this debate; C15 reads it for the judges recount. */
      release_key: string;
      /**
       * Side-by-side spec §5 (plan C15 ruling): the rule that chose this debate's served answer, from its propagation
       * receipt (`ledger.propagation_run.served_root_selection`, migration 0055): the run's latest selection sealed
       * before this answer version. A DR-184 catch-up receipt selects nothing (NULL) and is skipped; none reads as null.
       */
      served_root_rule: string | null;
      question_line: string;
      run_content_ciphertext: CryptoEnvelope | null;
      fact_bundle_id: string;
      facts: string[];
      facts_content_ciphertext: CryptoEnvelope | null;
      composed_text_id: string | null;
      composed_content_ciphertext: CryptoEnvelope | null;
      terminal: Answer["terminal"];
      serve_state: Answer["serve_state"];
      verdict_state: Answer["verdict_state"];
      verdict_unavailable: Answer["verdict_unavailable"];
      confidence_band: string | null;
      band_ceiling: Answer["band_ceiling"];
      answer_form: unknown;
      answer_content_ciphertext: CryptoEnvelope | null;
      segments: Answer["composed_text"] | null;
      residual_objections: string[];
      condition_marks: string[];
      badges: string[];
      reversal_point: string;
       builds_on_previous: Answer["builds_on_previous"];
       memory_disclosure: Answer["memory_disclosure"];
       risk_tier: Answer["risk_tier"];
       tier_source: Answer["tier_source"];
       tier_provenance_ref: string;
       envelope_basis: Readonly<Record<string, unknown>>;
       envelope_state: Answer["cost_envelope"]["state"];
       envelope_consumed: number;
       composition_budget_tier: Answer["composition_budget_tier"];
      conformance_segment_results: ConformanceJudgement[] | null;
      conformance_coverage_mode: ServeGateResult["coverageMode"] | null;
      conformance_record_id: string | null;
      conformance_content_ciphertext: CryptoEnvelope | null;
      sealed_at_seq: number | string;
      as_of: Date;
      relevant_as_of: Date;
      // A21, ruling F20 (the one R2 exception): the pinned core.run_role_assignment row rides this
      // single SELECT as a subselect instead of a second readRunRoleAssignment query per answer read.
      role_assignment_row: PinnedRoleAssignmentRow | null;
      // R2 (INTERFACE §9.8), like F20: the plain vote columns ride this one SELECT; the reasons stay sealed.
      // An empty array for every engine-1 run (no vote row). (pre-flight PF-R2b4.5) The stored `counted` column is a
      // hint and is not selected: the projection recounts (controller ruling R2b-B5.1).
      verdict_votes: Array<{
        judge_seat: number; maker: string; chosen_root_node_id: string | null; chosen_letter: string | null;
        conditional: boolean | null; same_as: string[][]; question_kind: string | null;
      }>;
      // Ruling R2b-B6.1: each root's author call site (its plan place, so its letter), read only for a run with vote rows.
      root_sites: Array<{ node_id: string; call_site_key: string }>;
    }>(
      `SELECT answer.answer_id, answer.answer_version, answer.run_id, identity.run_release_now(answer.run_id) AS release_key,
              (SELECT receipt.served_root_selection ->> 'rule'
                 FROM ledger.propagation_run AS receipt
                WHERE receipt.run_id = answer.run_id AND receipt.served_root_selection IS NOT NULL
                  AND receipt.at_seq < answer.sealed_at_seq
                ORDER BY receipt.at_seq DESC LIMIT 1) AS served_root_rule,
              run.question_line,
              run.content_ciphertext AS run_content_ciphertext,
              facts.fact_bundle_id, facts.facts,
              facts.content_ciphertext AS facts_content_ciphertext,
              composed.composed_text_id,
              composed.content_ciphertext AS composed_content_ciphertext,
              answer.terminal,
              answer.serve_state, answer.verdict_state, answer.verdict_unavailable,
              answer.confidence_band, answer.band_ceiling,
              answer.answer_form, answer.content_ciphertext AS answer_content_ciphertext,
              composed.segments, facts.residual_objections, answer.condition_marks,
               answer.badges, answer.reversal_point, answer.builds_on_previous, answer.memory_disclosure, answer.sealed_at_seq,
               run.risk_tier, run.tier_source, run.tier_provenance_ref, run.envelope_basis,
               (SELECT value_json #>> '{}' FROM core.run_progress_event
                WHERE run_id = run.run_id AND kind = 'ENVELOPE_STATE'
                ORDER BY at_seq DESC LIMIT 1) AS envelope_state,
               (SELECT (value_json #>> '{}')::integer FROM core.run_progress_event
                WHERE run_id = run.run_id AND kind = 'ENVELOPE_CONSUMED'
                ORDER BY at_seq DESC LIMIT 1) AS envelope_consumed,
               run.composition_budget_tier, conformance.segment_results AS conformance_segment_results,
              conformance.coverage_mode AS conformance_coverage_mode,
              conformance.conformance_record_id,
              conformance.content_ciphertext AS conformance_content_ciphertext,
              run.as_of, answer.relevant_as_of,
              (SELECT jsonb_build_object(
                        'assignment', pinned.assignment,
                        'strength', pinned.strength,
                        'stepped_down', pinned.stepped_down)
                 FROM core.run_role_assignment AS pinned
                WHERE pinned.run_id = run.run_id) AS role_assignment_row,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'judge_seat', vote.judge_seat, 'maker', vote.maker,
                        'chosen_root_node_id', vote.chosen_root_node_id::text,
                        'chosen_letter', vote.chosen_letter, 'conditional', vote.conditional,
                        'same_as', vote.same_as, 'question_kind', vote.question_kind) ORDER BY vote.judge_seat), '[]'::jsonb)
                 FROM ledger.verdict_vote AS vote
                WHERE vote.run_id = run.run_id) AS verdict_votes,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'node_id', root.node_id::text, 'call_site_key', entry.call_site_key)
                        ORDER BY root.created_at_seq, entry.sequence), '[]'::jsonb)
                 FROM core.node AS root
                 JOIN ledger.ledger_entry AS entry
                   ON entry.run_id = root.run_id AND entry.raw_artifact_ref = root.provenance_ref
                  AND entry.action_kind = 'MODEL_CALL'
                WHERE root.run_id = run.run_id AND root.parent_node_id IS NULL AND root.generation_status <> 'stale'
                  AND EXISTS (SELECT 1 FROM ledger.verdict_vote AS seated WHERE seated.run_id = run.run_id)) AS root_sites
       FROM serve.answer AS answer
       JOIN core.run AS run ON run.run_id = answer.run_id
       JOIN core.work_item AS work ON work.settled_artifact_ref = answer.answer_id
       JOIN serve.fact_bundle AS facts ON facts.fact_bundle_id = answer.fact_bundle_id
       LEFT JOIN serve.composed_text AS composed ON composed.composed_text_id = answer.composed_text_id
       LEFT JOIN serve.conformance_record AS conformance
         ON conformance.conformance_record_id = answer.conformance_record_id
       WHERE answer.answer_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3)
         AND ($4::integer IS NULL OR answer.answer_version = $4)
       ORDER BY answer.answer_version DESC LIMIT 1`,
      [answerId, access.ownerRef, access.legacyAskerId, version ?? null]
    );
    const row = answer.rows[0];
    if (row === undefined) return null;
    // A21: which models did each job — undefined when the run pinned no assignment,
    // or pinned one that does not parse (omitted whole and reported, never a failed answer).
    const modelAssignment = projectModelAssignment(row.role_assignment_row, row.run_id);
    // Dig-model revision W4-5: the rewrites are the owner's alone (the row above is the ownership check) and are read
    // before this answer's own lease, since each is sealed under its dig's key. A read inside a caller's lease (the
    // publication's, the review catch-up's: neither shows them) and a legacy asker's read carry none.
    const ownPage = access.ownerRef === null || isRunContentLeaseHeld() ? null : this.#ownPageOf(access.ownerRef, row.run_id);
    const ownReads = ownPage === null ? null
      : { rewrites: await this.#readPathRewrites(row.run_id, ownPage), main: await this.#readMainAnswerAndLines(row.run_id, ownPage) };
    const holdsPrivateDig = ownPage !== null && await ownPage.onPublicTree() && (await ownPage.read())?.since != null;
    const digModel = ownReads === null ? {} : { ...ownReads.rewrites.served, ...ownReads.main.served };
    // W4-3 (0141): the AI's newest suggestions per path, read here for the same reason: each set is sealed under the run that paid for it.
    const pathSuggestions: PathSuggestionSets = access.ownerRef === null || isRunContentLeaseHeld() ? { sets: new Map(), failed: new Set() }
      : await this.#readPathSuggestions(row.run_id);
    return this.#memory.withDisclosureContentLease([row.run_id],async () => {
    const [runContent, factContent, composedContent, answerContent, conformanceContent] = await Promise.all([
      decryptContentForRun<{ questionLine: string }>(
        this.pool, row.run_id, "core.run", row.run_id, row.run_content_ciphertext,
        { questionLine: row.question_line }
      ),
      decryptContentForRun<{ facts: string[]; residualObjections: string[] }>(
        this.pool, row.run_id, "serve.fact_bundle", row.fact_bundle_id,
        row.facts_content_ciphertext,
        { facts: row.facts, residualObjections: row.residual_objections }
      ),
      row.composed_text_id === null
        ? Promise.resolve({ segments: row.segments ?? [] })
        : decryptContentForRun<{ segments: Answer["composed_text"] }>(
          this.pool, row.run_id, "serve.composed_text", row.composed_text_id,
          row.composed_content_ciphertext, { segments: row.segments ?? [] }
        ),
      decryptContentForRun<{ answerForm: unknown }>(
        this.pool, row.run_id, "serve.answer",
        serveAnswerContentRef(row.answer_id, Number(row.answer_version)),
        row.answer_content_ciphertext, { answerForm: row.answer_form }
      ),
      readConformanceSegmentResults(
        this.pool, row.run_id, row.conformance_record_id,
        row.conformance_content_ciphertext, row.conformance_segment_results
      )
    ]);
    const staleness = await this.#liveness.readSubjectStaleness({
      runId: row.run_id,
      subjectKind: "ANSWER",
      subjectRef: row.answer_id,
      relevantAsOf: row.relevant_as_of
    });
    // V4 start step, Task 58b: a path debate's nodes and edges in one order, read once for both under this lease; null on R22 and v1.
    const pathPlaces = await this.#pathPlacesOf(row.run_id);
    const [nodes, edges, servedWeb] = await Promise.all([
      this.readNodesForRun(row.run_id, row.answer_id, row.answer_version, pathPlaces),
      this.readEdgesForRun(row.run_id, pathPlaces),
      this.#readServedWeb(row.run_id)
    ]);
    // V4 start step, Task 58 (Task 16's Answer.branches): a path debate's paths, each with its answer so far, opened under this lease; an
    // R22 debate reads its paths' ids only (none). Read inside a caller's lease too: the publication publishes them (Task 63).
    const firstBranches = await readAnswerBranches(postgresBranchReadPorts(this.pool), row.run_id, "ANSWER");
    const branches = firstBranches === null || ownReads === null ? firstBranches : settledItemsNow(firstBranches, ownReads.rewrites.settles);
    const numbers = await this.pool.query<{
      value: number;
      number_kind: string;
      source_ref: string;
      producer: string;
      replay_handle: string;
      provenance_ref: string;
      events: Array<{
        status: "PRESENT" | "EVICTED";
        reason: string | null;
        atSequence: number | string;
      }>;
    }>(
      `SELECT number.value, number.number_kind, number.source_ref, number.producer,
              number.replay_handle, number.provenance_ref::text,
              jsonb_agg(jsonb_build_object(
                'status', event.status, 'reason', event.reason, 'atSequence', event.at_seq
              ) ORDER BY event.at_seq) AS events
       FROM serve.served_number AS number
       JOIN serve.served_number_event AS event
         ON event.served_number_id = number.served_number_id
       WHERE number.answer_id = $1 AND number.answer_version = $2
       GROUP BY number.served_number_id, number.value, number.number_kind, number.source_ref,
                number.producer, number.replay_handle, number.provenance_ref
       ORDER BY number.served_number_id`,
      [row.answer_id, row.answer_version]
    );
    // Follow-up N1: the served answer as recorded (the position the served number's source_ref names), so the panel
    // leads with it even after a review catch-up refreshed the strengths; null for an answer with no served number.
    const servedRootNodeId = servedPositionOf(nodes, edges, numbers.rows.map((number) => number.source_ref));
    const currentRead = version === undefined;
    const eventStreams = numbers.rows.map((number) => number.events.map((event) => ({
      status: event.status,
      reason: event.reason,
      atSequence: Number(event.atSequence)
    })));
    const allEvents = eventStreams.flat();
    const answerServeState = deriveAnswerServeState({
      sealedServeState: row.serve_state,
      numberEvents: allEvents,
      readMode: currentRead ? "CURRENT" : "SEALED_VERSION"
    });
    const hasEviction = currentRead && allEvents.some((event) => event.status === "EVICTED");
    // The end game, stage 1: the structure of the very version whose text goes out: the main answer's current version (read above, so none
    // inside a caller's lease), else the first; with an evicted number the first text is withheld, and its structure with it.
    // A version the public page shows as its plain text alone has none here either: what no check read is not served to the author.
    const updated = ownReads?.main.version ?? "first";
    const structureHeld = ownReads === null || branches === null || await ownReads.main.holdsParts();
    const endGame = await endGameMembersOf(postgresEndGameReadPorts(this.pool), { runId: row.run_id, branches,
      version: (hasEviction && updated === "first") || !structureHeld ? null : updated,
      text: updated === "first" ? composedContent.segments.map((segment) => segment.text) : ownReads!.main.text,
      legacyAsker: access.ownerRef === null, dig: digModel.dig !== undefined });
    const conditionMarks = row.condition_marks.map((mark) => ConditionMarkSchema.parse(mark));
    for (const candidate of answerServeState.conditionMarks) {
      const mark = ConditionMarkSchema.parse(candidate);
      if (!conditionMarks.includes(mark)) conditionMarks.push(mark);
    }
    const numberSlots: Answer["number_slots"] = numbers.rows.map((number, index) => {
      const stream = eventStreams[index]!;
      const status = foldServedNumberEvents(
        stream,
        currentRead ? undefined : Number(row.sealed_at_seq)
      ).status;
      if (status === "EVICTED") return { status, mark: "MISSING-NUMBER" };
      return {
        status: "PRESENT",
        number: {
          value: Number(number.value),
          kind: number.number_kind,
          source: number.source_ref,
          producer: number.producer,
          provenance_ref: number.provenance_ref,
          replay_handle: number.replay_handle
        }
      };
    });
    const shadowSuppressions = await this.pool.query<Answer["shadow_suppressions"][number]>(
      `SELECT gate, subject_ref, would_have_suppressed, unlock_condition
       FROM serve.shadow_suppression
       WHERE answer_id = $1 AND answer_version = $2
       ORDER BY at_seq`,
      [row.answer_id, row.answer_version]
    );
    // DR-139(4): the served answer names each condition-mark record — the
    // owed-but-unexecuted checks ride here, one typed record per battery row.
    const conditionMarkRecords = await this.pool.query<{
      mark: string;
      scope: "answer" | "node";
      subject_ref: string;
      reason: string;
      lift_path: string | null;
      // T10 / codex r1 B3: the READ vocabulary. This row may have been sealed
      // before migration 0055, in which case it carries the retired rule — the
      // migration preserves it deliberately. Typing it live-only here made the
      // projection assert that a value it really returns cannot exist.
      served_root_rule: ServedRootRuleHistory | null;
      call_site_key: string | null;
      planned_leg_count: number | null;
      terminal_transport_outcome: "TIMED_OUT" | "FAILED" | null;
      // T6 / J14 ADDENDUM (1): narrowed at the READ because the column is
      // narrowed at the WRITE — `condition_mark_review_outcome_check` admits
      // only `cannot-assess` in this arm, VALID over the existing rows.
      review_outcome: "cannot-assess" | null;
      hidden_strength: number | null;
      hidden_score_threshold: number | null;
      hidden_score_threshold_source_ref: string | null;
      excluded_from_served_number: boolean | null;
      judged_basis_count: number | null;
      affected_node_ids: string[];
    }>(
      `SELECT mark, scope, subject_ref, reason, lift_path, served_root_rule,
              call_site_key, planned_leg_count, terminal_transport_outcome, review_outcome,
              hidden_strength, hidden_score_threshold, hidden_score_threshold_source_ref,
              excluded_from_served_number, judged_basis_count,
              ARRAY(SELECT link.node_id::text FROM serve.condition_mark_node AS link
                    WHERE link.condition_mark_id=serve.condition_mark.condition_mark_id
                    ORDER BY link.node_id) AS affected_node_ids
       FROM serve.condition_mark
       WHERE answer_id = $1 AND answer_version = $2
       ORDER BY at_seq`,
      [row.answer_id, row.answer_version]
    );
    // R2 (INTERFACE §9.8): how the comparing judges' choices fell, recounted from the stored letters, groups and makers
    // (controller ruling R2b-B5.1), each root lettered by its plan place (ruling R2b-B6.1); undefined for engine 1 (no
    // vote row). (pre-flight PF-R2b4.5) Side-by-side spec §5 (plan C15): another release's debate is recounted only
    // under the rule its sealed record names, when that is the rule this code implements (`judgesRecountApplies`);
    // otherwise no section, never numbers that might differ from the served verdict. The rule is the propagation
    // receipt's (`served_root_rule` above), never a condition-mark record's: those name a rule only for an
    // UNSERVED-MAKER-POSITION mark. No receipt or no rule reads as null.
    const judgesComparison = judgesRecountApplies({
      runReleaseKey: row.release_key, ownReleaseKey: this.#releaseKey, servedRootRule: row.served_root_rule
    })
      ? judgesComparisonOf(
        row.verdict_votes.map((vote) => ({
          judgeSeat: vote.judge_seat, maker: vote.maker, chosenRootNodeId: vote.chosen_root_node_id,
          chosenLetter: vote.chosen_letter, conditional: vote.conditional, sameAs: vote.same_as, questionKind: vote.question_kind
        })),
        nodes, edges,
        row.root_sites.map((site) => ({ nodeId: site.node_id, callSiteKey: site.call_site_key })),
        servedRootNodeId
      )
      : undefined;
    const abstention = await this.pool.query<Answer["abstention"] extends infer T ? Exclude<T, null> : never>(
      `SELECT kind, question_class, risk_tier, price, register_row_key,
              register_version::integer, register_source_ref, unlock_condition, ledger_unknown_ref
       FROM serve.abstention
       WHERE answer_id = $1 AND answer_version = $2
       ORDER BY at_seq LIMIT 1`,
      [row.answer_id, row.answer_version]
    );
    const memoryDisclosure = await this.#memory.readDisclosure(row.run_id);
    const storedValueHinges = await this.pool.query<Answer["value_hinges"][number] & {
      content_ciphertext: CryptoEnvelope | null;
    }>(
      `SELECT hinge.value_hinge_id::text AS value_hinge_ref,
              hinge.left_option_id AS left_option_ref, hinge.right_option_id AS right_option_ref,
              hinge.criterion_ids AS criterion_refs, hinge.weight_source, hinge.weight_owner,
              reversal.rejected_criteria, hinge.content_ciphertext
       FROM core.value_hinge AS hinge
       JOIN LATERAL (
         SELECT point.rejected_criteria FROM core.reversal_point AS point
         WHERE point.value_hinge_id=hinge.value_hinge_id ORDER BY point.at_seq DESC LIMIT 1
       ) AS reversal ON true
       WHERE hinge.run_id=$1 ORDER BY hinge.at_seq`, [row.run_id]
    );
    // V-6 (0069): an encrypted run's weight owner is sealed per hinge row.
    // Fix round 1 / 4: the run's key is prepared ONCE for all of them.
    const hingeCipher = storedValueHinges.rows.some((hinge) => (hinge.content_ciphertext ?? null) !== null)
      ? await prepareLeasedContentEncryptionForRun(this.pool, row.run_id)
      : null;
    let valueHinges: { rows: Answer["value_hinges"] };
    try {
      valueHinges = { rows: storedValueHinges.rows.map(({ content_ciphertext: envelope, ...hinge }) => ({
        ...hinge,
        weight_owner: hingeCipher === null || (envelope ?? null) === null
          ? hinge.weight_owner
          : decryptLeasedContentForRun<{ weightOwner: string | null }>(
            hingeCipher, "core.value_hinge", hinge.value_hinge_ref, envelope ?? null,
            { weightOwner: hinge.weight_owner }
          ).weightOwner
      })) };
      await hingeCipher?.assertLive();
    } finally {
      await hingeCipher?.close();
    }
    // What would change the answer now, and the cards a dig took: only once a dig gave back a result, so the story is read only then.
    const openNow = debateOpenNowOf({ pathRewrites: digModel.path_rewrites, mainAnswer: digModel.main_answer, change: null, objections: [] });
    // The notebook is read only where its version's own end game is served, and only for a narrower point it may say is argued by now.
    const argued = "end_game" in endGame && openNow.open_now?.some((item) => item.kind === "STILL_OPEN") === true ? await readArguedOf(this.pool, row.run_id, updated) : [];
    const digResults = openNow.open_now === undefined ? {} : debateOpenNowOf({ pathRewrites: digModel.path_rewrites, mainAnswer: digModel.main_answer,
      change: await this.#wouldChangeOf(row.run_id), objections: factContent.residualObjections, argued });
    return {
      answer_id: row.answer_id,
      answer_version: row.answer_version,
      run_ref: row.run_id,
      question_line: runContent.questionLine,
      terminal: hasEviction ? "COMPONENTS_ONLY" : row.terminal,
      verdict_state: hasEviction ? null : row.verdict_state,
      verdict_unavailable: hasEviction
        ? { reason_ref: "served-number:MISSING-NUMBER" }
        : row.verdict_unavailable,
      confidence_band: hasEviction ? null : row.confidence_band,
      band_ceiling: hasEviction ? null : row.band_ceiling,
      answer_form: hasEviction ? null : answerContent.answerForm,
      serve_state: answerServeState.serveState,
      composed_text: hasEviction ? [] : composedContent.segments,
      number_slots: numberSlots,
      abstention: abstention.rows[0] ?? null,
      shadow_suppressions: shadowSuppressions.rows,
      // Plan 2026-10-30 W3-3: each point's checked sources and looked-up flag; the very same points without web rows.
      nodes: withWebSources(nodes, servedWeb),
      edges,
      badges: staleness.badge === null || row.badges.includes(staleness.badge)
        ? row.badges
        : [...row.badges, staleness.badge],
      residual_objections: factContent.residualObjections,
      value_hinges: valueHinges.rows,
      condition_marks: conditionMarks,
      condition_mark_records: conditionMarkRecords.rows.map((record) => ({
        mark: ConditionMarkSchema.parse(record.mark),
        scope: record.scope,
        subject_ref: record.subject_ref,
        reason: record.reason,
        lift_path: record.lift_path,
        served_root_rule: record.served_root_rule,
        call_site_key: record.call_site_key,
        planned_leg_count: record.planned_leg_count,
        terminal_transport_outcome: record.terminal_transport_outcome,
        review_outcome: record.review_outcome,
        hidden_strength: record.hidden_strength === null ? null : Number(record.hidden_strength),
        hidden_score_threshold: record.hidden_score_threshold === null ? null : Number(record.hidden_score_threshold),
        hidden_score_threshold_source_ref: record.hidden_score_threshold_source_ref,
        excluded_from_served_number: record.excluded_from_served_number,
        judged_basis_count: record.judged_basis_count,
        affected_node_ids: record.affected_node_ids
      })),
      reversal_point: row.reversal_point,
      builds_on_previous: {
        value: memoryDisclosure?.matched === true,
        answer_ref: memoryDisclosure?.prior?.answer_id ?? null
      },
      memory_disclosure: memoryDisclosure === null ? null : {
        ...memoryDisclosure,
        prior: memoryDisclosure.prior === null ? null : { ...memoryDisclosure.prior },
        agreed_fields: [...memoryDisclosure.agreed_fields],
        disagreed_fields: [...memoryDisclosure.disagreed_fields],
        not_compared_fields: [...memoryDisclosure.not_compared_fields],
        pulls: memoryDisclosure.pulls.map((pull) => ({ ...pull })),
        candidates_not_linked: memoryDisclosure.candidates_not_linked.map((candidate) => ({ ...candidate })),
        unlink: { ...memoryDisclosure.unlink }
      },
      risk_tier: row.risk_tier,
      tier_source: row.tier_source,
      tier_provenance_ref: row.tier_provenance_ref,
      cost_envelope: {
        basis: publicCostEnvelopeBasis(row.envelope_basis),
        state: row.envelope_state,
        consumed_model_attempts: Number(row.envelope_consumed),
        protected_core: "NEVER_SKIPPABLE"
      },
      composition_budget_tier: row.composition_budget_tier,
      conformance_outcome: deriveConformanceOutcome(
        row.conformance_coverage_mode ?? "NOT_RUN",
        conformanceContent ?? []
      ),
      ledger_digest_handle: `ledger:${row.run_id}`,
      inspection_handle: `inspection:${row.answer_id}`,
      as_of: row.as_of.toISOString(),
      staleness_state: staleness.state,
      relevant_as_of: staleness.relevantAsOf,
      ...(modelAssignment === undefined ? {} : { model_assignment: modelAssignment }),
      ...(judgesComparison === undefined ? {} : { judges_comparison: judgesComparison }),
      // Plan 2026-10-30 W3-3: each path's web search and other pages; absent when the debate kept no web rows.
      // W4-3: the kinds code finds on each path joined the AI's (`#readServedWeb`); none at level 10, which cannot be dug.
      // V4 start step, Task 55b (owner F14): a path debate's web paths are its path ids, so code reads the points under each path's root in
      // force (0160's, as the branches name them); an R22 answer hands none (today's bytes).
      ...(servedWeb === null ? {} : { web: webWithDigSuggestions(servedWeb.web, nodes, edges, digModel.dig?.level ?? null, pathSuggestions.sets,
        branches === null ? undefined : new Map(branches.paths.flatMap((path) => path.root_node_id === null ? [] : [[path.path_id, path.root_node_id] as const])),
        // A path whose AI suggestions could not be made this time says so, never "none offered".
        pathSuggestions.failed) }),
      // Dig-model revision W4-5: each rewritten path and, on a dig, what it dug; absent when no dig touched the debate.
      ...digModel,
      ...(holdsPrivateDig ? { holds_private_dig: true as const } : {}),
      ...digResults,
      // On a dig, whether the AI's suggestions for its own paths may still arrive, so its page keeps reading until they do.
      ...(digModel.dig !== undefined && digSuggestionsPending({ dig: digModel.dig, web: servedWeb?.web ?? null, sets: new Set(pathSuggestions.sets.keys()), now: Date.now() })
        ? { dig: { ...digModel.dig, suggestions_pending: true as const } } : {}),
      // V4 start step, Task 58: a path debate's paths (each its own branch); absent on every R22 answer.
      ...(branches === null ? {} : { branches }),
      // The end game, stage 1, last: `end_game`, its version named before it, or `advice_line`; neither on a judgement debate (today's answer, byte for byte).
      ...endGame
    };
    });
  }

  /**
   * One served debate as a list row reads it: the stored answer row of `version` (the newest when absent), with its question,
   * its synthesis text and the events of its served numbers. The same row, the same ownership rule and the same joins as the
   * debate's own page (readAnswerProjection), but nothing of the debate is opened here: no point, no source, no path. Null as
   * there: no such answer, or not this person's.
   */
  async #readAnswerListHead(answerId: string, access: ReturnType<typeof normalizeRunOwnership>, version?: number): Promise<AnswerListHead | null> {
    const answer = await this.pool.query<AnswerListHead>(
      `SELECT answer.answer_id, answer.answer_version, answer.run_id,
              run.question_line, run.content_ciphertext AS run_content_ciphertext,
              composed.composed_text_id, composed.content_ciphertext AS composed_content_ciphertext, composed.segments,
              answer.serve_state, answer.verdict_state, answer.relevant_as_of,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'status', event.status, 'reason', event.reason, 'atSequence', event.at_seq) ORDER BY event.at_seq), '[]'::jsonb)
                 FROM serve.served_number AS number
                 JOIN serve.served_number_event AS event ON event.served_number_id = number.served_number_id
                WHERE number.answer_id = answer.answer_id AND number.answer_version = answer.answer_version) AS number_events
       FROM serve.answer AS answer
       JOIN core.run AS run ON run.run_id = answer.run_id
       JOIN core.work_item AS work ON work.settled_artifact_ref = answer.answer_id
       JOIN serve.fact_bundle AS facts ON facts.fact_bundle_id = answer.fact_bundle_id
       LEFT JOIN serve.composed_text AS composed ON composed.composed_text_id = answer.composed_text_id
       WHERE answer.answer_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3)
         AND ($4::integer IS NULL OR answer.answer_version = $4)
       ORDER BY answer.answer_version DESC LIMIT 1`,
      [answerId, access.ownerRef, access.legacyAskerId, version ?? null]
    );
    return answer.rows[0] ?? null;
  }

  /**
   * What the debate's own page would say its serve state and synthesis text are, for the end check's comparison
   * (synthesisTextOf): the page as it stands now ("CURRENT": a served number put out since leaves the parts only), or one
   * version as it was sealed. The text is opened with the page's key for the debate.
   */
  #synthesisOfListHead(head: AnswerListHead, ciphers: ReadonlyMap<string, LeasedRunCipher>, readMode: "CURRENT" | "SEALED_VERSION"):
    Pick<Answer, "serve_state" | "composed_text"> {
    const events = head.number_events.map((event) => ({ status: event.status, reason: event.reason, atSequence: Number(event.atSequence) }));
    const evicted = readMode === "CURRENT" && events.some((event) => event.status === "EVICTED");
    const stored = { segments: head.segments ?? [] };
    return {
      serve_state: deriveAnswerServeState({ sealedServeState: head.serve_state, numberEvents: events, readMode }).serveState,
      composed_text: evicted ? [] : head.composed_text_id === null ? stored.segments
        : decryptLeasedContentForRun<{ segments: Answer["composed_text"] }>(
          ciphers.get(head.run_id)!, "serve.composed_text", head.composed_text_id, head.composed_content_ciphertext, stored
        ).segments
    };
  }

  /**
   * The list row of the newest version of one served debate: each field as the debate's own page says it (readAnswerProjection),
   * read on its own. The question is opened with the page's key; whether the answer is stale, whether it builds on an earlier
   * debate and which models made its points are read without opening anything.
   */
  async #answerListRowOf(head: AnswerListHead, ciphers: ReadonlyMap<string, LeasedRunCipher>): Promise<AnswerListRow> {
    const events = head.number_events.map((event) => ({ status: event.status, reason: event.reason, atSequence: Number(event.atSequence) }));
    const hasEviction = events.some((event) => event.status === "EVICTED");
    const question = decryptLeasedContentForRun<{ questionLine: string }>(
      ciphers.get(head.run_id)!, "core.run", head.run_id, head.run_content_ciphertext, { questionLine: head.question_line }
    );
    const staleness = await this.#liveness.readSubjectStaleness({
      runId: head.run_id, subjectKind: "ANSWER", subjectRef: head.answer_id, relevantAsOf: head.relevant_as_of
    });
    const abstention = await this.pool.query<Answer["abstention"] extends infer T ? Exclude<T, null> : never>(
      `SELECT kind, question_class, risk_tier, price, register_row_key,
              register_version::integer, register_source_ref, unlock_condition, ledger_unknown_ref
       FROM serve.abstention
       WHERE answer_id = $1 AND answer_version = $2
       ORDER BY at_seq LIMIT 1`,
      [head.answer_id, head.answer_version]
    );
    return {
      answer_id: head.answer_id,
      answer_version: head.answer_version,
      run_ref: head.run_id,
      question_line: question.questionLine,
      verdict_state: hasEviction ? null : head.verdict_state,
      abstention: abstention.rows[0] ?? null,
      serve_state: deriveAnswerServeState({ sealedServeState: head.serve_state, numberEvents: events, readMode: "CURRENT" }).serveState,
      staleness_state: staleness.state,
      builds_on_previous: await this.#memory.readBuildsOnPrevious(head.run_id),
      models: await this.#readPointModels(head.run_id)
    };
  }

  /**
   * The models that made the debate's points, each once, in the order its page lists the points (readNodesForRun: the
   * points with a judgement and a restatement, none set aside; a path debate path by path). Only who made each point is
   * read, never its words.
   */
  async #readPointModels(runId: string): Promise<string[]> {
    const made = await this.pool.query<{
      node_id: string; maker: string | null; model_id: string | null; model_version: string | null;
      provider: string | null; provider_ref: string | null;
    }>(
      `SELECT node.node_id::text AS node_id, artifact.maker, artifact.model_id, artifact.model_version,
              artifact.provider, artifact.provider_ref
       FROM core.node AS node
       LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = node.provenance_ref
       WHERE node.run_id = $1 AND node.generation_status <> 'stale'
         AND EXISTS (SELECT 1 FROM ledger.reduced_judgement AS judgement WHERE judgement.node_id = node.node_id)
         AND EXISTS (SELECT 1 FROM core.stranger_restatement AS restatement
                     WHERE restatement.subject_kind = 'node' AND restatement.subject_id = node.node_id)
       ORDER BY node.created_at_seq`,
      [runId]
    );
    const places = await this.#pathPlacesOf(runId);
    const rows = places === null ? made.rows : inPathOrder(made.rows, (row) => row.node_id, places);
    return [...new Set(rows.flatMap((row) => projectNodeMakerLineage(row)?.model_id ?? []))];
  }

  /**
   * The person's debates, newest first. Side-by-side C9 (spec 2026-10-21 §4): a run a re-admission superseded
   * (`core.run_supersession`, 0123) is left out of both lists and the count, so a question re-admitted from the
   * waiting line shows once, as its newest run.
   *
   * Final fix wave P4: a re-admission copy that never became the debate is left out the same way, so the person never
   * sees an orphan next to the real debate — one recorded FAILED with RUN_SETUP_FAILED:READMISSION (its START failed,
   * or a later tick closed it), and one whose START never committed and whose FAILED record has not landed yet
   * (`READMISSION_ORPHANS`: 0123's core.list_unstarted_readmissions over the person's runs still waiting in line). Only
   * what the API's runtime login already reads (core.work_item, core.run_wait, core.run_wait_start, core.run_supersession)
   * and calls (core.list_unstarted_readmissions, EXECUTE for debateai_billing_runtime); no migration.
   */
  async readAnswerIndex(ownership: RunOwnershipInput, limit: number, offset: number): Promise<AnswerIndex> {
    const access = normalizeRunOwnership(ownership);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_OWNER_PRIVATE_HISTORY_SCAN
      || !Number.isInteger(offset) || offset < 0) {
      throw new TypedDomainError(
        "ANSWER_INDEX_PAGE_INVALID",
        "An explicit bounded positive limit and nonnegative offset are required"
      );
    }
    const [page, count] = await Promise.all([
      this.pool.query<{
        kind: "ANSWER" | "OPEN_RUN";
        answer_id: string | null;
        run_ref: string;
        question_line: string;
        created_at_sequence: string;
      }>(
        `WITH ${READMISSION_ORPHANS}, served AS (
           SELECT DISTINCT ON (run.run_id)
             'ANSWER'::text AS kind,
             answer.answer_id,
             run.run_id AS run_ref,
             run.question_line,
             run.created_at_seq AS created_at_sequence
           FROM core.run AS run
           JOIN serve.answer AS answer ON answer.run_id = run.run_id
           WHERE core.run_is_owned_by(run.run_id,$1,$2)
             AND (run.content_encryption_version IS DISTINCT FROM 1
               OR core.run_private_content_is_live(run.run_id))
             AND NOT serve.run_removed_by_synthesis_check(run.run_id)
             AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS s WHERE s.old_run_id = run.run_id)
           ORDER BY run.run_id, answer.sealed_at_seq DESC
         ), open_run AS (
           SELECT
             'OPEN_RUN'::text AS kind,
             NULL::uuid AS answer_id,
             run.run_id AS run_ref,
             run.question_line,
             run.created_at_seq AS created_at_sequence
           FROM core.run AS run
           WHERE core.run_is_owned_by(run.run_id,$1,$2)
             AND (run.content_encryption_version IS DISTINCT FROM 1
               OR core.run_private_content_is_live(run.run_id))
             AND NOT serve.run_removed_by_synthesis_check(run.run_id)
             AND NOT EXISTS (SELECT 1 FROM serve.answer AS answer WHERE answer.run_id = run.run_id)
             AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS s WHERE s.old_run_id = run.run_id)
             ${NOT_A_READMISSION_ORPHAN}
             ${NOT_A_REPORT_RUN}
         )
         SELECT kind, answer_id, run_ref, question_line, created_at_sequence
         FROM (SELECT * FROM served UNION ALL SELECT * FROM open_run) AS debate
         ORDER BY created_at_sequence DESC
         LIMIT $3 OFFSET $4`, [access.ownerRef, access.legacyAskerId, limit, offset]
      ),
      this.pool.query<{ count: string }>(
        `WITH ${READMISSION_ORPHANS}
         SELECT count(*)::text AS count FROM core.run AS run
         WHERE core.run_is_owned_by(run.run_id,$1,$2)
           AND (run.content_encryption_version IS DISTINCT FROM 1
             OR core.run_private_content_is_live(run.run_id))
           AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS s WHERE s.old_run_id = run.run_id)
           -- S01-R37 (t_9931dbe1): a debate the check removed is deleted for its owner before its keys are destroyed.
           AND NOT serve.run_removed_by_synthesis_check(run.run_id)
           ${NOT_A_READMISSION_ORPHAN}
           ${NOT_A_REPORT_RUN}`,
        [access.ownerRef, access.legacyAskerId]
      )
    ]);
    if (page.rows.length === 0) {
      return AnswerIndexSchema.parse({ items: [], open_runs: [], limit, offset, total: Number(count.rows[0]?.count ?? 0) });
    }
    return this.#memory.withDisclosureContentLease(
      page.rows.map((row) => row.run_ref),
      async () => {
      const answerRows = page.rows.filter((row): row is typeof row & { answer_id: string } => row.kind === "ANSWER" && row.answer_id !== null);
      const checkRepository = new SynthesisCheckRepository(this.pool);
      const reviewRepository = new PublicationReviewRepository(this.pool);
      // Each listed debate's key is loaded once for the whole page, under the page's lease.
      const ciphers = await prepareLeasedContentEncryptionForRuns(this.pool, answerRows.map((row) => row.run_ref));
      const closeCiphers = async (): Promise<void> => { for (const cipher of ciphers.values()) await cipher.close(); };
      const answers = await (async () => {
      try {
      const rows = await Promise.all(answerRows.map(async (row) => {
        const head = await this.#readAnswerListHead(row.answer_id, access);
        if (head === null) return { row, answer: null, synthesisFlag: null, publicationReview: null };
        const answer = await this.#answerListRowOf(head, ciphers);
        const records = await checkRepository.readRecords({
          runId: answer.run_ref, answerId: answer.answer_id, maxVersion: answer.answer_version
        });
        // A check made on an earlier version counts for this one only while the synthesis text is the same. The texts are
        // opened only then: a check on the listed version itself needs none.
        const origins = [...new Set(records.map((record) => record.synthesisOriginVersion))]
          .filter((origin) => origin !== answer.answer_version);
        const listedText = origins.length === 0 ? null : synthesisTextOf(this.#synthesisOfListHead(head, ciphers, "CURRENT"));
        const originTexts = new Map(await Promise.all(origins.map(async (origin) => {
          const earlier = await this.#readAnswerListHead(answer.answer_id, access, origin);
          return [origin, earlier === null ? null : synthesisTextOf(this.#synthesisOfListHead(earlier, ciphers, "SEALED_VERSION"))] as const;
        })));
        const verdict = verdictOfRecord(records, (origin) =>
          origin === answer.answer_version || originTexts.get(origin) === listedText
        );
        const flagged = verdict?.verdict === "FLAGGED";
        const publicationReview = flagged ? await (async () => {
          const reviewRecords = access.ownerRef === null ? [] : await reviewRepository.readStates({
            ownerRef: access.ownerRef, runId: answer.run_ref, answerId: answer.answer_id
          });
          const state = reviewStateOf(reviewRecords, verdict.synthesisOriginVersion);
          const visibility = await this.pool.query<{ state: string }>(
            `SELECT state FROM core.run_visibility_event
             WHERE run_id=$1 ORDER BY at_seq DESC LIMIT 1`, [answer.run_ref]
          );
          return {
            review_state: state.state,
            asks_used: state.asksUsed,
            visibility: visibility.rows[0]?.state === "PUBLISHED" ? "PUBLISHED" as const : "PRIVATE" as const
          };
        })() : null;
        return {
          row, answer,
          synthesisFlag: flagged ? { verdict: "FLAGGED" as const } : null,
          publicationReview
        };
      }));
      await ciphers.values().next().value?.assertLive();
      return rows;
      } finally {
        await closeCiphers();
      }
      })();
      const runRepository = new RunRepository(this.pool);
      const openRows = page.rows.filter((row) => row.kind === "OPEN_RUN");
      const openRuns = await Promise.all(openRows.map(async (row) => ({
        row,
        projection: await runRepository.readLoadingProjection(row.run_ref, access)
      })));
      return AnswerIndexSchema.parse({
        items: answers.flatMap(({ answer, row, synthesisFlag, publicationReview }) => answer === null ? [] : [{
          answer_id: answer.answer_id,
          run_ref: answer.run_ref,
          answer_version: answer.answer_version,
          question_line: answer.question_line,
          verdict_state: answer.verdict_state,
          abstention: answer.abstention,
          serve_state: answer.serve_state,
          staleness_state: answer.staleness_state,
          builds_on_previous: answer.builds_on_previous,
          synthesis_flag: synthesisFlag,
          publication_review: publicationReview,
          created_at_sequence: Number(row.created_at_sequence),
          // DL3-F2: the row's own model lineage, so the library page reads no answer a second time.
          models: answer.models
        }]),
        open_runs: openRuns.flatMap(({ row, projection }) => projection === null ? [] : [{
          run_ref: projection.runRef,
          question_line: projection.questionLine,
          state: projection.state,
          terminal_reason: projection.terminalReason,
          created_at_sequence: Number(row.created_at_sequence)
        }]),
        limit,
        offset,
        total: Number(count.rows[0]?.count ?? 0)
      });
      }
    );
  }

  async readRunAnswerProjection(runId: string, ownership: RunOwnershipInput): Promise<Answer | null> {
    const access = normalizeRunOwnership(ownership);
    const result = await this.pool.query<{ answer_id: string }>(
      `SELECT answer.answer_id FROM serve.answer AS answer
       JOIN core.run AS run ON run.run_id=answer.run_id
       WHERE answer.run_id=$1 AND core.run_is_owned_by(run.run_id,$2,$3)
       ORDER BY answer.answer_version DESC LIMIT 1`, [runId, access.ownerRef, access.legacyAskerId]
    );
    const answerId = result.rows[0]?.answer_id;
    return answerId === undefined ? null : this.readAnswerProjection(answerId, access);
  }

  /**
   * Which stored versions of a debate's answer its author's data export may hold, by update id: every one they wrote or paid for, whatever the
   * page's check says of it, and a visitor's only while the public page shows it (`isVersionOnOwnPage`; when their own page stands still plays no
   * part, since the public page shows it all the same). Ids alone: nothing of the check, and nobody's name. Rejects when it cannot be read.
   */
  async readExportableVersions(runId: string, ownership: RunOwnershipInput): Promise<ReadonlySet<string>> {
    const { ownerRef } = normalizeRunOwnership(ownership);
    const rows = ownerRef === null || !await this.#ownsRun(runId, ownership) ? null
      : await new PostgresTreeUpdateRunnerRepository(this.pool).readMainAnswers(runId);
    if (ownerRef === null || rows === null) throw new TypeError("EXPORTABLE_VERSIONS_UNREADABLE");
    const { onPage } = await this.#ownPageOf(ownerRef, runId).versions(rows, false);
    return new Set(rows.filter(onPage).map((row) => row.update_id));
  }

  /**
   * V4 start step, Task 58 (spec 2026-11-03 §2 item 7; items map-d2, journey-f1, wait-d1): a path debate's paths as they stand while it
   * runs, for the owner's run read: each path LOOKING until its own answer so far is stored, while the others keep working (Task 57's
   * reader, phase RUN), opened inside the debate's content lease. The ids are read first, codes only, so an R22 debate, or a path debate
   * whose paths are not named yet, takes no lease and reads null. Another person's debate, and one erased meanwhile, read null too.
   */
  async readRunBranches(runId: string, ownership: RunOwnershipInput): Promise<AnswerBranches | null> {
    if (!await this.#ownsRun(runId, ownership)) return null;
    const ports = postgresBranchReadPorts(this.pool);
    if (await ports.readStartPathIds(runId) === null) return null;
    try {
      return await withRunContentLease(this.pool, [runId], () => readAnswerBranches(ports, runId, "RUN"));
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
      throw error;
    }
  }

  /**
   * V4 start step, Task 58 (items wait-d1, journey-f1, wait-f16): each path's step line, dots and findings while a path debate runs, for
   * the owner's run read (Task 57's reader): null for an R22 debate and for another person's, [] while the paths are being chosen. Only
   * the found points' words are opened; a debate erased meanwhile reads null, as the other served reads do.
   */
  async readRunPathProgress(runId: string, ownership: RunOwnershipInput): Promise<readonly RunPathProgress[] | null> {
    if (!await this.#ownsRun(runId, ownership)) return null;
    try {
      return await readPathProgressOfRun(postgresPathProgressReadPorts(this.pool), runId);
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
      throw error;
    }
  }

  /**
   * The end game, stage 1: whether the answer of the owner's own running debate is being written or checked (./branches.ts `readAnswerStep`),
   * for a run read whose paths are all done; null for another person's debate and for one whose receipt holds no end game. Nothing is opened.
   */
  async readRunAnswerStep(runId: string, ownership: RunOwnershipInput): Promise<RunAnswerStep | null> {
    return await this.#ownsRun(runId, ownership) ? readAnswerStepOfRun(this.pool, runId) : null;
  }

  /** Whether the debate is this person's (core.run_is_owned_by, the rule every served read applies first). */
  async #ownsRun(runId: string, ownership: RunOwnershipInput): Promise<boolean> {
    const access = normalizeRunOwnership(ownership);
    const owned = await this.pool.query(
      "SELECT 1 FROM core.run AS run WHERE run.run_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3)",
      [runId, access.ownerRef, access.legacyAskerId]
    );
    return (owned.rowCount ?? 0) > 0;
  }

  async recordInvestigationRequest(input: {
    readonly answerId: string;
    readonly gapRef: string;
    readonly ownership: RunOwnershipInput;
    readonly userInput: string | null;
  }): Promise<InvestigationAccepted | null> {
    // S-LANG follow-up policy: this write does not change the run's stored
    // language. user_input stops at RECORDED today and is not model-prompted.
    // If a later path sends it to a model, detect that utterance for that call
    // only; never translate or relabel sibling nodes already stored on the run.
    const access = normalizeRunOwnership(input.ownership);
    const candidate = (await this.pool.query<{ answer_version: number; run_id: string }>(
      `SELECT answer.answer_version,answer.run_id
       FROM serve.answer AS answer
       WHERE answer.answer_id=$1
       ORDER BY answer.answer_version DESC LIMIT 1`,
      [input.answerId]
    )).rows[0];
    if (candidate === undefined) return null;
    return withRunContentLease(this.pool,[candidate.run_id],async () => {
    const requestRef = randomUUID();
    const replayHandle = `investigation-request:${requestRef}`;
    const content = input.userInput === null ? null : await encryptAttestedContentForRun(
      this.pool, candidate.run_id, "core.investigation_request", requestRef,
      { userInput: input.userInput }
    );
    // The runtime login may neither lock core.run nor insert core.investigation_request itself. 0155's definer locks
    // the run only when the caller owns it and its private content is live, checks the owner again after the lock (a
    // concurrent owner-event insert takes the same run lock), and writes the row. It answers NULL for every refusal, so
    // a foreign answer, an absent one and a missing gap all look the same.
    const recorded = await this.pool.query<{ request_ref: string | null }>(
      `SELECT core.record_owned_investigation_request($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10) AS request_ref`,
      [requestRef, candidate.run_id, input.answerId, input.gapRef, access.ownerRef, access.legacyAskerId,
        content === null ? input.userInput : CONTENT_CIPHERTEXT_SENTINEL, replayHandle,
        content === null ? null : JSON.stringify(content.envelope), content?.attestation ?? null]
    );
    if ((recorded.rows[0]?.request_ref ?? null) === null) return null;
    return Object.freeze({ request_ref: requestRef, status: "RECORDED" as const, replay_handle: replayHandle });
    });
  }

  /**
   * How many AI calls the reader's own debate made, and what for (./run-calls.ts), with the totals of it and the digs below
   * it (./run-totals.ts); null for another's debate or none. Totals that cannot be read are left out, with one content-free
   * journal line: the per-path counts still answer.
   */
  async readRunCallsProjection(runId: string, ownership: RunOwnershipInput): Promise<RunCalls | null> {
    const access = normalizeRunOwnership(ownership);
    const owner = await this.pool.query<{ run_id: string }>(
      `SELECT run.run_id::text AS run_id FROM core.run AS run WHERE run.run_id=$1 AND core.run_is_owned_by(run.run_id,$2,$3) LIMIT 1`,
      [runId, access.ownerRef, access.legacyAskerId]
    );
    if (owner.rows[0] === undefined) return null;
    const [calls, totals] = await Promise.all([readRunCalls(this.pool, runId), readRunTotals(this.pool, runId).catch((error: unknown) => {
      console.error(JSON.stringify({ event: "serve.run_totals_unread", diagnostic: error instanceof Error ? error.name : "UNKNOWN" }));
      return null;
    })]);
    return totals === null ? calls : { ...calls, totals };
  }

  /**
   * What the owner's list knows of a page of their runs (./run-totals.ts readOwnRunListFacts): each run's totals as its own page counts
   * them, the run it was dug from, and whether the owner's dig on a public debate still has its page. One query for the whole page.
   * Nothing for a legacy asker (no owner to ask for), and a run that is not the owner's is simply absent.
   */
  async readOwnRunListFactsProjection(runIds: readonly string[], ownership: RunOwnershipInput): Promise<ReadonlyMap<string, OwnRunListFacts>> {
    const access = normalizeRunOwnership(ownership);
    if (access.ownerRef === null || runIds.length === 0) return new Map();
    return readOwnRunListFacts(this.pool, access.ownerRef, runIds);
  }

  async readExecutionLedgerDigest(answerId: string, ownership: RunOwnershipInput): Promise<ExecutionLedgerDigest | null> {
    const access = normalizeRunOwnership(ownership);
    const owner = await this.pool.query<{ run_id: string }>(
      `SELECT answer.run_id FROM serve.answer AS answer
       JOIN core.run AS run ON run.run_id=answer.run_id
       WHERE answer.answer_id=$1 AND core.run_is_owned_by(run.run_id,$2,$3) LIMIT 1`,
      [answerId, access.ownerRef, access.legacyAskerId]
    );
    const runId = owner.rows[0]?.run_id;
    if (runId === undefined) return null;
    const [entries, nodes, work] = await Promise.all([this.pool.query<{
      entry_ref: string; action_kind: string; subject_ref: string; outcome: string;
      actor_ref: string; started_at: Date; finished_at: Date;
    }>(
      `SELECT ledger_entry_id::text AS entry_ref, action_kind, subject_item_id AS subject_ref,
              outcome, actor_ref, started_at, finished_at
       FROM ledger.ledger_entry
       WHERE run_id=$1
         AND NOT evaluator.ledger_entry_is_authenticated_scope(ledger_entry_id)
       ORDER BY sequence`, [runId]
    ), this.pool.query<{ node_id: string }>(
      // Reclaim resume (migration 0119): a node a later copy set aside ('stale') is not one of the run's current nodes.
      `SELECT node_id::text FROM core.node WHERE run_id=$1 AND generation_status <> 'stale' ORDER BY created_at_seq`, [runId]
    ), this.pool.query<{ node_set: unknown; state: string; claim_deadline: Date | null }>(
      `SELECT node_set, state, claim_deadline FROM core.work_item WHERE run_id=$1`, [runId]
    )]);
    const readAt = new Date();
    const rawItems = nodes.rows.flatMap((node) => {
      const matching = work.rows.filter((item) => Array.isArray(item.node_set) && item.node_set.includes(node.node_id));
      if (matching.length === 0) return [];
      const active = matching.find((item) => item.state === "READY" || item.state === "CLAIMED" || item.state === "WAIT");
      const storedState = matching.some((item) => item.state === "FAILED") ? "FAILED"
        : active !== undefined ? "ACTIVE" : "DONE";
      const derived = deriveWorkReadState({
        storedState,
        deadline: active?.state === "CLAIMED" ? active.claim_deadline : null,
        readAt
      });
      return [sanitizeServeItem({
        nodeId: node.node_id,
        status: derived.state === "DONE" ? "READY" : derived.state === "ACTIVE" ? "PENDING" : "ERROR",
        ...(derived.reason === undefined ? {} : { reason: derived.reason })
      })];
    });
    const validated = validateServeItems({
      ledgerProduced: true,
      items: rawItems,
      currentNodeIds: nodes.rows.map((node) => node.node_id)
    });
    const reconciled = reconcileServeItems({
      currentNodes: nodes.rows.map((node) => ({
        nodeId: node.node_id,
        workActive: work.rows.some((item) => Array.isArray(item.node_set)
          && item.node_set.includes(node.node_id)
          && (item.state === "READY" || item.state === "CLAIMED" || item.state === "WAIT"))
      })),
      items: validated
    });
    return ExecutionLedgerDigestSchema.parse({
      answer_id: answerId,
      run_ref: runId,
      work_items: reconciled.map((item) => ({
        node_ref: item.nodeId,
        status: item.status,
        reason: item.reason ?? null
      })),
      entries: entries.rows.map((row) => ({
        entry_ref: row.entry_ref, action_kind: row.action_kind, subject_ref: row.subject_ref,
        outcome: row.outcome, actor_ref: row.actor_ref,
        started_at: row.started_at.toISOString(), finished_at: row.finished_at.toISOString()
      }))
    });
  }

  async readInspectionProjection(answerId: string, ownership: RunOwnershipInput, version?: number): Promise<Inspection | null> {
    const access = normalizeRunOwnership(ownership);
    const result = await this.pool.query<{
      answer_id: string;
      answer_version: number;
      terminal: Answer["terminal"];
      coverage_mode: Inspection["conformance"]["coverage_mode"] | null;
      run_id: string;
      segment_results: Array<{ segmentId: string; state: "JUDGED" | "SAMPLED_PASSED" | "NOT_SAMPLED"; conforms: boolean }> | null;
      conformance_record_id: string | null;
      conformance_content_ciphertext: CryptoEnvelope | null;
    }>(
      `SELECT answer.answer_id, answer.answer_version, answer.terminal, answer.run_id,
              conformance.coverage_mode, conformance.segment_results,
              conformance.conformance_record_id,
              conformance.content_ciphertext AS conformance_content_ciphertext
       FROM serve.answer AS answer
       JOIN core.run AS run ON run.run_id = answer.run_id
       LEFT JOIN serve.conformance_record AS conformance
         ON conformance.conformance_record_id = answer.conformance_record_id
       WHERE answer.answer_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3)
         AND ($4::integer IS NULL OR answer.answer_version = $4)
       ORDER BY answer.answer_version DESC LIMIT 1`,
      [answerId, access.ownerRef, access.legacyAskerId, version ?? null]
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    const segmentResults = await readConformanceSegmentResults(
      this.pool, row.run_id, row.conformance_record_id,
      row.conformance_content_ciphertext, row.segment_results
    );
    const segmentSuppressions = await this.pool.query<Inspection["segment_suppressions"][number]>(
      `SELECT segment_id, evicted_number_ref
       FROM serve.segment_suppression
       WHERE answer_id = $1 AND answer_version = $2
       ORDER BY at_seq`,
      [row.answer_id, row.answer_version]
    );
    const shadowSuppressions = await this.pool.query<Inspection["shadow_suppressions"][number]>(
      `SELECT gate, subject_ref, would_have_suppressed, unlock_condition
       FROM serve.shadow_suppression
       WHERE answer_id = $1 AND answer_version = $2
       ORDER BY at_seq`,
      [row.answer_id, row.answer_version]
    );
    return {
      answer_id: row.answer_id,
      answer_version: row.answer_version,
      conformance: {
        outcome: deriveConformanceOutcome(row.coverage_mode ?? "NOT_RUN", segmentResults ?? []),
        coverage_mode: row.coverage_mode ?? "NOT_RUN",
        segment_results: (segmentResults ?? []).map((segment) => ({
          segment_id: segment.segmentId,
          state: segment.state,
          conforms: segment.conforms
        }))
      },
      segment_suppressions: segmentSuppressions.rows,
      shadow_suppressions: shadowSuppressions.rows
    };
  }

  async readNodeProjection(answerId: string, nodeId: string, ownership: RunOwnershipInput): Promise<Node | null> {
    const access = normalizeRunOwnership(ownership);
    const owner = await this.pool.query<{ run_id: string; answer_version: number }>(
      `SELECT answer.run_id, answer.answer_version FROM serve.answer AS answer
       JOIN core.run AS run ON run.run_id = answer.run_id
       JOIN core.work_item AS work ON work.settled_artifact_ref = answer.answer_id
       WHERE answer.answer_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3) LIMIT 1`,
      [answerId, access.ownerRef, access.legacyAskerId]
    );
    const runId = owner.rows[0]?.run_id;
    if (runId === undefined) return null;
    const answerVersion = owner.rows[0]!.answer_version;
    // Plan 2026-10-30 W3-3: the point with its sources and flag, read under one lease (the node read borrows it).
    return withRunContentLease(this.pool, [runId], async () => {
      const nodes = await this.readNodesForRun(runId, answerId, answerVersion);
      return withWebSources(nodes, await this.#readServedWeb(runId)).find((node) => node.node_id === nodeId) ?? null;
    });
  }

  /**
   * Dig-model revision W4-5: the debate's path rewrites and, on a dig, what it dug (0134's turns and rewrites, 0135's
   * picks, 0133's investigation), shaped by ./path-rewrites.ts. Through the runtime role's readers, which the API's role
   * reaches by membership (so the runner's and the tests' runtime pools keep reading answers), and only after the answer
   * row's ownership check. Each rewrite's text and each dig's picks are opened under that dig's key and the story lines
   * under their debate's, inside one lease over every debate concerned. A debate no dig touched, which is no dig either,
   * costs two reads and serves exactly as before; one erased while it is read is served without its rewrites.
   * W4-8 (Q-D3): for a finished rewrite, the points of the path's debate and of each dig whose rewrite rests on its own
   * points are read too, each debate's points with ITS served web (so a checked extract only ever counts for the debate
   * that holds it), and the rewritten path's trust words are worked out from them by ./path-rewrites.ts.
   */
  /**
   * R22 decisions 3 and 5: the versions the tree's changes wrote of this debate's main answer, and its place, time and purpose lines, each
   * sealed under this debate's own key. Nothing for a debate with neither. A dig has none of its own.
   */
  /**
   * What would change the answer as the map shows it: the newest story's checked "change" line (apps/ui/lib/v4/mapModel.ts `turningPoint`),
   * never the answer's reversal point, which is the judge's own note. Read inside the answer's own lease; null when there is no such line.
   */
  async #wouldChangeOf(runId: string): Promise<string | null> {
    const story = (await this.pool.query<{ story_id: string; content: unknown; content_ciphertext: CryptoEnvelope | null }>(
      `SELECT story.story_id::text AS story_id, story.content, story.content_ciphertext FROM serve.answer_story AS story
        WHERE story.run_id = $1 ORDER BY story.answer_version DESC, story.created_at DESC LIMIT 1`, [runId])).rows[0];
    let line = "";
    if (story !== undefined) {
      const opened = await decryptContentForRun<unknown>(this.pool, runId, "serve.answer_story", story.story_id, story.content_ciphertext, story.content)
        .catch(() => null);
      const body = StoryBodySchema.safeParse(typeof opened === "object" && opened !== null ? (opened as { readonly body?: unknown }).body : undefined);
      line = body.success ? body.data.short.change.text.trim() : "";
    }
    return line.length > 0 ? line : null;
  }

  /**
   * The author's own page for one answer read (./own-page.ts), each part read once and only when asked for. Rows of the author's own private digs
   * alone cost one read, and no row at all none. The public page is asked only on a debate with a visitor's version or text: for those, and for the author's
   * own public ones, which may rest on them; when that cannot be read none of them is let through, and one line without content says so.
   * The runner's login reads an owner's answer too (the review catch-up) and may not ask what only the site's logins may (0147): for it the page
   * never stands still, and no visitor's version is known to have been let through. It shows nobody a page, and uses none of these rows. The
   * site's own reader (the one that names its release) refused the same reads is a fault of its set-up, and is said in one line.
   */
  #ownPageOf(ownerRef: string, runId: string): OwnPageOfRead {
    const reader = new PostgresOwnPageReader(this.pool);
    const refusedToLogin = (error: unknown): boolean => typeof error === "object" && error !== null && "code" in error && error.code === "42501";
    const tell = (event: string, diagnostic: string): void => console.error(JSON.stringify({ event, run_id: runId, diagnostic }));
    let told = this.#releaseKey === undefined;
    const notThisLogins = (error: unknown): null => {
      if (!refusedToLogin(error)) throw error;
      if (!told) tell("serve.own_page_unread", "42501");
      told = true;
      return null;
    };
    let read: Promise<OwnPageRead | null> | undefined;
    const once = (): Promise<OwnPageRead | null> => read ??= reader.read(ownerRef, runId).catch(notThisLogins);
    let members: Promise<ReadonlySet<string>> | undefined;
    // A public dig is never a member of an investigation (0263), so a member is one of the author's private digs.
    const membersOf = (): Promise<ReadonlySet<string>> => members ??= new PostgresInvestigationRunnerRepository(this.pool).ofRun(runId)
      .then((investigation) => new Set((investigation?.members ?? []).map((member) => member.run_id.toLowerCase())));
    /** Of these digs, those that belong to the public page: anybody's but the author's private ones. */
    const publicOf = async (digs: readonly DigOfRow[]): Promise<ReadonlySet<string>> => {
      if (digs.length === 0) return new Set();
      const known = await membersOf();
      const others = [...new Set(digs.map((dig) => dig.run.toLowerCase()))].filter((id) => !known.has(id));
      if (others.length === 0) return new Set();
      const page = await once();
      const asked = others.filter((id) => page?.privateDigs.has(id) !== true);
      // The author's dig by the version's own record of who paid for it (it outlasts a deleted dig), or by who owns the run.
      const paid = new Set(digs.filter((dig) => isPaidByAuthor(dig.paidBy, ownerRef)).map((dig) => dig.run.toLowerCase()));
      const own = await reader.ownedOf(ownerRef, asked.filter((id) => !paid.has(id) && page?.publicDigs.has(id) !== true));
      return new Set(asked.filter((id) => page?.publicDigs.has(id) === true || (!paid.has(id) && !own.has(id))));
    };
    const sinceOf = async (onPublicSide: ReadonlySet<string>): Promise<string | null> => (onPublicSide.size === 0 ? null : (await once())?.since ?? null);
    const noneLetThrough = (error: unknown): ReadonlyMap<string, string> => {
      if (this.#releaseKey !== undefined || !refusedToLogin(error)) tell("serve.page_check_unread", error instanceof Error ? error.name : "UNKNOWN");
      return new Map();
    };
    const climbed = (entry: PathLineEntry): boolean => (entry.climb_step ?? 0) > 0;
    /** The rows of these lines as the shared rule follows them, and when the page took a climbed one, asked only when `needed` says so of the texts with none shown. `paid`: digs whose version the author paid for, theirs also once deleted. */
    const textsOf = async (lines: readonly (readonly PathLineEntry[])[], needed: (texts: readonly (readonly OwnPageReadText[])[]) => boolean, paid: ReadonlySet<string> = new Set()) => {
      const onPublicSide = await publicOf(lines.flat().map((entry) => ({ run: entry.run_id })));
      const authors = onPublicSide.size === 0 ? undefined : (await once())?.publicDigs;
      const isPublic = (entry: PathLineEntry): boolean => onPublicSide.has(entry.run_id.toLowerCase());
      // What the author's own climbed rows say they were written on.
      const reads = new Map<string, UnshownRead>();
      for (const entry of lines.flat()) {
        if (entry.entry_id === null || !climbed(entry) || !isPublic(entry) || authors?.has(entry.run_id.toLowerCase()) !== true) continue;
        for (const [id, one] of await readUnshownReads(this.pool, entry.run_id, PATH_UPDATE_CARRIER, [{ id: entry.entry_id, content: entry.content }])) reads.set(id, one);
      }
      const textsWhen = (shown: (entry: PathLineEntry) => boolean): readonly (readonly OwnPageReadText[])[] => lines.map((line) => line
        .filter((entry) => (entry.state === "READY" || entry.state === "READY_WITH_RESERVATION") && entry.entry_id !== null && (climbed(entry) || !(entry.held || entry.hidden)))
        .map((entry) => ({ id: entry.entry_id!, positionRef: entry.position_ref, publicSide: isPublic(entry), byAuthor: authors?.has(entry.run_id.toLowerCase()) === true || paid.has(entry.run_id.toLowerCase()),
          climbed: climbed(entry), shown: climbed(entry) && shown(entry), writtenAt: entry.recorded_at, unchecked: isUncheckedLevel(entry),
          read: reads.get(entry.entry_id!.toLowerCase()) ?? null })));
      const took = !needed(textsWhen(() => false)) ? new Map<string, string>()
        : await reader.climbedShown([...new Set(lines.flat().filter((entry) => isPublic(entry) && climbed(entry)).map((entry) => entry.run_id.toLowerCase()))]).catch(noneLetThrough);
      // A climbed text that came out unchanged: the page's text of that name is another row's.
      const tookAt = (entry: PathLineEntry): string | undefined => (isUncheckedLevel(entry) ? undefined : took.get(climbedTextKey(entry.run_id, entry.position_ref)));
      return { onPublicSide, isPublic, tookAt, texts: textsWhen((entry) => tookAt(entry) !== undefined) };
    };
    const restingIn = (texts: readonly (readonly OwnPageReadText[])[]): ReadonlySet<string> => new Set(texts.flatMap((line) => [...pathTextsRestingOnUnshown(line)]));
    return Object.freeze({
      read: once,
      onPublicTree: async () => await new PostgresPublicTreeRepository(this.pool).readTreeOfRun(runId).catch(notThisLogins) !== null,
      cut: async (digRunIds) => {
        const onPublicSide = await publicOf(digRunIds.map((run) => ({ run })));
        const since = await sinceOf(onPublicSide);
        return (digRunId, at) => isOnOwnPage({ publicSide: onPublicSide.has(digRunId.toLowerCase()), at }, since);
      },
      pathTexts: async (lines) => {
        // The public page is asked only when a text of the author's may rest on a visitor's.
        const { onPublicSide, isPublic, tookAt, texts } = await textsOf(lines, (unshown) => restingIn(unshown).size > 0);
        const since = await sinceOf(onPublicSide);
        const resting = restingIn(texts);
        return (entry) => {
          if (entry.entry_id === null || !resting.has(entry.entry_id.toLowerCase())) return isOnOwnPage({ publicSide: isPublic(entry), at: entry.recorded_at }, since);
          const at = tookAt(entry);
          return at !== undefined && isOnOwnPage({ publicSide: true, at }, since);
        };
      },
      versions: async (rows, everCut) => {
        const onPublicSide = await publicOf(rows.map((row) => ({ run: row.trigger_run_id, paidBy: row.paid_by_owner_ref })));
        // A version a public dig of the author's wrote may have read a visitor's text of a path: those alone are opened, and the debate's paths read for them.
        const authorsPublic = rows.filter((row) => isPaidByAuthor(row.paid_by_owner_ref, ownerRef) && onPublicSide.has(row.trigger_run_id.toLowerCase()));
        const reads = await readUnshownReads(this.pool, runId, MAIN_ANSWER_UPDATE_CARRIER, authorsPublic.map((row) => ({ id: row.update_id, content: row.content })));
        const readOf = (row: VersionOfPage): UnshownRead => reads.get(row.update_id.toLowerCase()) ?? null;
        const mayRest = (line: readonly OwnPageReadText[]): boolean => authorsPublic.some((row) => mayHoldUnshown(readOf(row), line, row.recorded_at));
        const line = authorsPublic.length === 0 ? [] : (await textsOf([(await new PostgresTreeUpdateRunnerRepository(this.pool).readLine(runId)) ?? []],
          (texts) => texts.some(mayRest), new Set(authorsPublic.map((row) => row.trigger_run_id.toLowerCase())))).texts[0]!;
        const isVisitors = (row: VersionOfPage): boolean => !isPaidByAuthor(row.paid_by_owner_ref, ownerRef) && onPublicSide.has(row.trigger_run_id.toLowerCase());
        const pageTook = await reader.letThrough(mayRest(line) || rows.some(isVisitors) ? [...onPublicSide] : []).catch(noneLetThrough);
        const since = everCut === false ? null : await sinceOf(onPublicSide);
        const resting = ownVersionsResting(rows.map((row) => ({ id: row.update_id, basedOn: row.based_on_update_id, visitors: isVisitors(row),
          shown: pageTook.has(row.trigger_run_id.toLowerCase()), authorsPublic: authorsPublic.includes(row), writtenAt: row.recorded_at, read: readOf(row) })), line);
        const judged = (row: VersionOfPage) => ({ publicSide: onPublicSide.has(row.trigger_run_id.toLowerCase()), paidByAuthor: isPaidByAuthor(row.paid_by_owner_ref, ownerRef),
          restsOnUnshown: resting.has(row.update_id.toLowerCase()), writtenAt: row.recorded_at, pageTookAt: pageTook.get(row.trigger_run_id.toLowerCase()) ?? null });
        return {
          onPage: (row) => isVersionOnOwnPage(judged(row), since),
          holdsParts: async (row) => standsAsOwn(judged(row)) || await reader.keepsParts(runId, row.trigger_run_id, (_event, detail) => tell("serve.page_check_unread", String(detail.code)))
            .catch((error: unknown) => {
              noneLetThrough(error);
              return false;
            })
        };
      }
    });
  }

  /** `version`: whose text the answer serves with these (`servedVersionKeyOf`), so its end game is read and no other's. */
  async #readMainAnswerAndLines(runId: string, ownPage: OwnPageOfRead): Promise<{ served: Pick<Answer, "main_answer" | "purpose_lines">; version: AnswerVersionKey;
    /** A newer version's texts as stored; empty for "first", whose text is the answer's own. */
    text: readonly string[];
    /** Whether that version's structure may be served beside its text (`OwnPageOfRead.versions`); the first answer's always. */
    holdsParts: () => Promise<boolean> }> {
    const first = { version: "first", text: [], holdsParts: async () => true } as const;
    const tree = new PostgresTreeUpdateRunnerRepository(this.pool);
    const [stored, sealedLines, whole] = await Promise.all([tree.readMainAnswers(runId), tree.readPurposeLines(runId), tree.readLine(runId)]);
    // Which versions are on the author's page: a visitor's only while the public page shows it, and only if the page took it before the author's
    // page stood still; the author's own whatever the page's check says. A version a public dig is still writing is no part of a page that stands still.
    const { onPage, holdsParts } = await ownPage.versions(stored ?? []);
    const versions = stored?.filter(onPage) ?? null;
    const inWriting = (whole ?? []).filter((entry) => entry.state === "WRITING");
    const mayShow = await ownPage.cut(inWriting.map((entry) => entry.run_id));
    const writing = inWriting.some((entry) => mayShow(entry.run_id, entry.recorded_at));
    if ((versions === null || versions.length === 0) && sealedLines === null && !writing) return { served: {}, ...first };
    try {
      return await withRunContentLease(this.pool, [runId.toLowerCase()], async () => {
        const ciphers = await prepareLeasedContentEncryptionForRuns(this.pool, [runId.toLowerCase()]);
        const cipher = ciphers.get(runId.toLowerCase())!;
        try {
          const rows = (versions ?? []).map((row) => ({ row, opened: row.content === null ? null
            : decryptLeasedContentForRun<unknown>(cipher, MAIN_ANSWER_UPDATE_CARRIER, row.update_id, row.content, null) }));
          const lines = sealedLines === null ? null : PurposeLinesSchema.safeParse(
            decryptLeasedContentForRun<unknown>(cipher, RUN_PURPOSE_LINES_CARRIER, runId, sealedLines, null));
          await cipher.assertLive();
          const main = serveMainAnswer(rows, writing);
          const version = servedVersionKeyOf(rows, main);
          const inForce = rows.find(({ row }) => row.update_id === version)?.row;
          return { served: { ...(main === null ? {} : { main_answer: main }), ...(lines?.success === true ? { purpose_lines: lines.data } : {}) },
            version, text: storedVersionTextOf(rows, version), holdsParts: async () => inForce === undefined || await holdsParts(inForce) };
        } finally {
          await cipher.close();
        }
      });
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return { served: {}, ...first };
      throw error;
    }
  }

  /** `settles`: what each rewritten path settles now, for the paths' cards (`settledItemsNow`); never served itself. */
  async #readPathRewrites(runId: string, ownPage: OwnPageOfRead): Promise<Readonly<{ served: Pick<Answer, "path_rewrites" | "dig">; settles: ReturnType<typeof newestSettlesOf> }>> {
    const none = { served: {}, settles: newestSettlesOf([]) };
    const store = new PostgresDigModelRunnerRepository(this.pool);
    const tree = new PostgresTreeUpdateRunnerRepository(this.pool);
    const pickStore = new PostgresDigPicksRunnerRepository(this.pool);
    const read: PathRewritesRead | null = await store.readPathRewrites(runId);
    if (read === null) return none;
    let ownPicks: DigPicksRead | null | undefined;
    if (read.paths.length === 0 && read.own === null) {
      ownPicks = await pickStore.read(runId);
      if (ownPicks === null) return none;
    }
    const investigation = await new PostgresInvestigationRunnerRepository(this.pool).ofRun(runId);
    const members = investigation?.members ?? [];
    // W5-1: each written version's newest covered rewrite (0136), the "changed since" count's cut-off.
    const coveredByVersion = new Map<number, string | null>(investigation === null ? [] : ((await new PostgresInvestigationReportRunnerRepository(this.pool)
      .readOfRun(runId).catch(() => null))?.reports ?? []).map((entry) => [entry.report_version, entry.covered_rewrite_recorded_at] as const));
    const levels = new Map(digLevelsOf(members));
    const levelOf = (digRunId: string): number | null => levels.get(digRunId.toLowerCase()) ?? null;
    const own = read.own;
    const parentTurns = own === null ? [] : ((await store.readPathRewrites(own.parent_run_id))?.paths ?? [])
      .filter((entry) => entry.position_ref === own.position_ref);
    // Q-D5: a path is marked when a dig below the dig of that path finished a rewrite of its own.
    const below = digsBelowOf(members, read.paths.map((entry) => entry.run_id));
    const finished = new Set<string>();
    for (const digRunId of new Set([...below.values()].flat())) {
      const state = (await store.readPathRewrites(digRunId))?.own?.state;
      if (state === "READY" || state === "READY_WITH_RESERVATION") finished.add(digRunId);
    }
    // R22 decision 2: each path's whole line: its digs' rewrites and the rows a change climbed up from below.
    const ownLine = read.paths.length === 0 ? null : await tree.readLine(runId);
    const parentLine = own === null ? null : await tree.readLine(own.parent_run_id);
    const turnsOf = (open: (line: readonly PathLineEntry[] | null) => readonly PathLineEntry[] | null) => ({
      onLine: turnsOnTheLine(read.paths, open(ownLine), runId),
      onParentLine: own === null ? [] : turnsOnTheLine(parentTurns, open(parentLine), own.parent_run_id)
        .filter((turn) => turn.entry.position_ref === own.position_ref)
    });
    let { onLine, onParentLine } = turnsOf((line) => line);
    // A debate dug privately and published afterwards holds, on the same line, the rows strangers' public digs wrote, each sealed under the
    // stranger's own run, which this reader may not open: the lease below would then refuse the whole read. Those rows are left out and the
    // rest is served as before. Only a run outside this debate's own investigation is asked about (none on a line of the reader's own
    // digs alone), once, under the reader's row security; a run the reader sees whose content was erased is kept, so the lease still
    // refuses it as before.
    const known = new Set([runId, ...(own === null ? [] : [own.parent_run_id]), ...levels.keys()].map((id) => id.toLowerCase()));
    const closed = await this.#runsNotOpenToReader([...onLine, ...onParentLine].map((turn) => turn.entry.run_id.toLowerCase())
      .filter((id) => !known.has(id)));
    // Nor is a row a public dig wrote since the author's own page stands still, their own public dig's too.
    const onPage = await ownPage.pathTexts([ownLine ?? [], parentLine ?? []]);
    // A public dig is no member of the investigation (0263), and a row without a level leaves its whole path out. One of the author's own is told by where its
    // row stands: one below the debate whose path it was dug on, and one more for each level the row climbed. Another person's row is never listed here, also
    // for a reader whose login sees that person's run (the data download's): its words may be ones the page does not show.
    const outside = [...(ownLine ?? []), ...(parentLine ?? [])].filter((entry) => !known.has(entry.run_id.toLowerCase()));
    const authors = outside.length === 0 ? null : await ownPage.read();
    const isAuthors = (id: string): boolean => authors!.publicDigs.has(id) || authors!.privateDigs.has(id);
    const anothers = new Set(authors === null ? [] : outside.map((entry) => entry.run_id.toLowerCase()).filter((id) => !isAuthors(id)));
    const digsOwn = new Set<string>();
    if (authors !== null) {
      for (const [debate, line] of [[runId, ownLine], [own?.parent_run_id ?? runId, parentLine]] as const) {
        const above = levelOf(debate) ?? 0;
        for (const { run_id: dug, entry_id: entryId, climb_step: step } of (line ?? []).filter((entry) => outside.includes(entry) && isAuthors(entry.run_id.toLowerCase()))) {
          levels.set(dug.toLowerCase(), above + 1 + (step ?? 0));
          if (step === 0 && entryId !== null) digsOwn.add(entryId.toLowerCase());
        }
      }
    }
    // A private dig's own rewrite has its fates in 0134's reader, not on the line.
    const rewriteFates = new Map([...read.paths, ...parentTurns].map((entry) => [entry.run_id.toLowerCase(), entry] as const));
    ({ onLine, onParentLine } = turnsOf((line) => line === null ? null : authorsListOf(line, {
      listed: (entry) => !entry.held && !entry.hidden && !closed.has(entry.run_id.toLowerCase()) && !anothers.has(entry.run_id.toLowerCase()) && onPage(entry),
      finished: (entry) => entry.state === "READY" || entry.state === "READY_WITH_RESERVATION",
      fatesOf: (entry) => {
        const { fate_before: before, fate_after: after } = entry.source === "PATH_REWRITE" ? rewriteFates.get(entry.run_id.toLowerCase()) ?? entry : entry;
        return { before, after };
      }
    })));
    const scope = [...new Set([runId, ...onLine.map((turn) => turn.entry.run_id), ...(own === null ? [] : [own.parent_run_id]),
      ...onParentLine.map((turn) => turn.entry.run_id)].map((id) => id.toLowerCase()))];
    try {
      return await withRunContentLease(this.pool, scope, async () => {
        const ciphers = await prepareLeasedContentEncryptionForRuns(this.pool, scope);
        try {
          const cipherOf = (id: string) => ciphers.get(id.toLowerCase())!;
          const picksOf = async (digRunId: string): Promise<DigPicksRead | null> => {
            if (ownPicks !== undefined && digRunId.toLowerCase() === runId.toLowerCase()) return ownPicks;
            // A pick set that does not open is no words of the person's: the verdict is then not shown (Q-D4).
            return pickStore.read(digRunId).catch((error: unknown) => { if (error instanceof TypeError) return null; throw error; });
          };
          const turnOf = async ({ entry, climbed, changed }: (typeof onLine)[number]): Promise<RewriteTurn> => {
            // A public dig's own rewrite stands among the climbed rows, but it is the dig's: nothing below it changed the path.
            const marked = climbed && (entry.rewrite_id === null || !digsOwn.has(entry.rewrite_id.toLowerCase())) ? { climbed: { changed } } : {};
            if ((entry.state !== "READY" && entry.state !== "READY_WITH_RESERVATION") || entry.rewrite_id === null) {
              return { entry, opened: null, ownWords: null, ...marked };
            }
            const opened = decryptLeasedContentForRun<unknown>(cipherOf(entry.run_id), climbed ? PATH_UPDATE_CARRIER : PATH_REWRITE_CARRIER, entry.rewrite_id,
              (entry.content ?? null) as CryptoEnvelope | null, null);
            const picks = entry.verdict_outcome === null ? null : await picksOf(entry.run_id);
            return { entry, opened, ownWords: picks === null ? null : ownWordsOf(picks.picks), ...marked };
          };
          const storyBodyOf = async (debateRunId: string): Promise<unknown> => {
            const story = (await this.pool.query<{ story_id: string; content: unknown; content_ciphertext: CryptoEnvelope | null }>(
              `SELECT story.story_id::text AS story_id, story.content, story.content_ciphertext
                 FROM serve.answer_story AS story
                WHERE story.run_id = $1
                ORDER BY story.answer_version DESC, story.created_at DESC
                LIMIT 1`, [debateRunId])).rows[0];
            if (story === undefined) return undefined;
            const opened = decryptLeasedContentForRun<unknown>(cipherOf(debateRunId), "serve.answer_story", story.story_id,
              story.content_ciphertext, story.content);
            return typeof opened === "object" && opened !== null ? (opened as { readonly body?: unknown }).body : undefined;
          };
          const storyLinesOf = async (debateRunId: string): Promise<ReadonlyMap<string, string>> =>
            storyPathLinesOf(await storyBodyOf(debateRunId));
          // W4-8: each debate's points as the trust rule reads them, with its own served web, read once per debate.
          const pointsRead = new Map<string, DebatePoints>();
          const readPoints = async (debateRunId: string): Promise<void> => {
            const key = debateRunId.toLowerCase();
            if (pointsRead.has(key)) return;
            // The lease's scope names each debate in lower case.
            const served = await this.#readServedWeb(key);
            const nodes = withWebSources(await this.readNodesForRun(key), served);
            pointsRead.set(key, { points: new Map(nodes.map((node) => [node.node_id.toLowerCase(), node] as const)),
              free: webRanOnFree(served?.web) });
          };
          /** W4-8: what the trust words of `debateRunId`'s paths are counted from, when `pathTurns` has a finished rewrite. */
          const trustSourcesOf = async (debateRunId: string, pathTurns: readonly RewriteTurn[]):
            Promise<((positionRef: string) => PathTrustSources) | undefined> => {
            const done = pathTurns.filter((candidate) => candidate.opened !== null);
            if (done.length === 0) return undefined;
            const own: ReadonlyMap<string, StoryPathPoints> = storyPathPointsOf(await storyBodyOf(debateRunId));
            await readPoints(debateRunId);
            for (const candidate of done) if (restsOnOf(candidate.opened).length > 0) await readPoints(candidate.entry.run_id);
            const pointsOf = (id: string): DebatePoints | null => pointsRead.get(id.toLowerCase()) ?? null;
            return (positionRef) => ({ own: own.get(positionRef) ?? null, parent: pointsOf(debateRunId), digOf: pointsOf });
          };

          const turns: RewriteTurn[] = [];
          for (const turn of onLine) turns.push(await turnOf(turn));
          const trustOf = await trustSourcesOf(runId, turns);
          const pathRewrites = turns.length === 0 ? null : servePathRewrites({
            turns, levelOf, storyLines: await storyLinesOf(runId), changedBelow: changedBelowPathsOf(read.paths, below, finished),
            report: latestWrittenReportOf(investigation?.closings ?? [], coveredByVersion), ...(trustOf === undefined ? {} : { trustOf })
          });

          const kept = await picksOf(runId);
          let dig: Answer["dig"] | null = null;
          if (kept !== null) {
            let rewrite: NonNullable<Answer["dig"]>["rewrite"] = null;
            if (own !== null) {
              const parentHistory: RewriteTurn[] = [];
              for (const turn of onParentLine) parentHistory.push(await turnOf(turn));
              const parentTrust = await trustSourcesOf(own.parent_run_id, parentHistory);
              // The dig's rewrite as its parent's path serves it: written on the same earlier text, so `changed` agrees,
              // and its trust words are the same (W4-8).
              rewrite = pathHistoryOf({ turns: parentHistory, levelOf,
                storyLine: (await storyLinesOf(own.parent_run_id)).get(own.position_ref) ?? null,
                ...(parentTrust === undefined ? {} : { trust: parentTrust(own.position_ref) }) })
                .find((step) => step.turn.entry.run_id.toLowerCase() === runId.toLowerCase() && step.turn.climbed === undefined)?.rewrite ?? null;
            }
            const member = members.find((candidate) => candidate.run_id.toLowerCase() === runId.toLowerCase());
            dig = serveDig({ parentRunId: kept.parentRunId, positionRef: kept.positionRef, places: member?.places ?? [],
              level: levelOf(runId), picks: kept.picks, rewrite });
          }
          await cipherOf(runId).assertLive();
          return { served: { ...(pathRewrites === null ? {} : { path_rewrites: pathRewrites }), ...(dig === null ? {} : { dig }) }, settles: newestSettlesOf(turns) };
        } finally {
          // One close closes every debate's prepared key (the lease is the outer one, released by it).
          await ciphers.get(scope[0]!)?.close();
        }
      });
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return none;
      throw error;
    }
  }

  /**
   * Of `runIds` (lower case), those this pool's reader cannot see in core.run: under the API's request login, another person's runs (row
   * security hides them, and the content lease refuses a run it cannot see). A run the reader sees is never in it, erased or not. No query
   * for none.
   */
  async #runsNotOpenToReader(runIds: readonly string[]): Promise<ReadonlySet<string>> {
    const asked = [...new Set(runIds)];
    if (asked.length === 0) return new Set();
    const seen = new Set((await this.pool.query<{ run_id: string }>("SELECT run.run_id::text AS run_id FROM core.run AS run WHERE run.run_id = ANY($1::uuid[])",
      [asked])).rows.map((row) => row.run_id.toLowerCase()));
    return new Set(asked.filter((id) => !seen.has(id)));
  }

  /**
   * Each path's newest set of the AI's suggestions in the suggestions store, by its position in lower case, each opened under its own run's key;
   * and the positions whose newest set says the AI could not make suggestions this time (`failed`).
   */
  async #readPathSuggestions(runId: string): Promise<PathSuggestionSets> {
    const sets = new Map<string, readonly DigSuggestion[]>();
    const failed = new Set<string>();
    const rows = await new PostgresPathSuggestionsRepository(this.pool).readOfRun(runId);
    if (rows === null || rows.length === 0) return { sets, failed };
    const scope = [...new Set(rows.map((row) => row.run_id.toLowerCase()))];
    try {
      return await withRunContentLease(this.pool, scope, async () => {
        const ciphers = await prepareLeasedContentEncryptionForRuns(this.pool, scope);
        try {
          for (const row of rows) {
            const opened = decryptLeasedContentForRun<unknown>(ciphers.get(row.run_id.toLowerCase())!, PATH_SUGGESTIONS_CARRIER, row.set_id, row.content, null);
            const position = row.position_ref.toLowerCase();
            sets.set(position, pathSuggestionsOfSet(opened));
            // The newest set decides: a failed one that a later set replaced is no longer said.
            if (pathSuggestionsFailed(opened)) failed.add(position);
            else failed.delete(position);
          }
          return { sets, failed };
        } finally {
          await ciphers.get(scope[0]!)?.close();
        }
      });
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return { sets: new Map(), failed: new Set() };
      throw error;
    }
  }

  /**
   * Plan 2026-10-31 decision 12: what the AIs found before a debate was set aside by an update (no answer will ever carry it):
   * each page's address and title, reader 1's note and the shown quotes, all of which outlive the passages (decision 7). The
   * caller has already checked the debate is the person's. Empty when the debate kept no page or its content was erased.
   */
  async readRunFound(runId: string): Promise<readonly RunFoundPage[]> {
    const repository = new PostgresWebEvidenceRepository(this.pool);
    const [stored, shownQuotes] = await Promise.all([repository.read(runId), new PostgresPassageRetentionRepository(this.pool).readShownQuotes(runId)]);
    if (stored === null || stored.pages.length === 0) return Object.freeze([]);
    try {
      return await withRunContentLease(this.pool, [runId], async () => {
        const cipher = await prepareLeasedContentEncryptionForRun(this.pool, runId);
        try {
          const found: RunFoundPage[] = [];
          for (const page of [...stored.pages].sort((a, b) => a.rank - b.rank).slice(0, 64)) {
            const about = decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content, null) as Readonly<{ url?: unknown; site?: unknown; title?: unknown }> | null;
            const reading = stored.readings.find((row) => row.page_id === page.page_id && row.reader === 1 && row.outcome === "READ");
            const line = reading === undefined ? null
              : decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content, null) as Readonly<{ note?: unknown; line?: unknown }> | null;
            const quotes = (shownQuotes ?? []).filter((quote) => quote.page_id === page.page_id).slice(0, 32)
              .map((quote) => (decryptLeasedContentForRun<unknown>(cipher, WEB_SHOWN_QUOTE_CARRIER, quote.extract_id, quote.content, null) as Readonly<{ quote?: unknown }> | null)?.quote);
            const parsed = RunFoundPageSchema.safeParse({ url: about?.url, site: about?.site, title: typeof about?.title === "string" && about.title.trim() !== "" ? about.title : about?.site,
              note: typeof line?.note === "string" && line.note.trim() !== "" ? line.note : typeof line?.line === "string" && line.line.trim() !== "" ? line.line : null,
              quotes: quotes.filter((quote): quote is string => typeof quote === "string" && quote.trim() !== "") });
            if (parsed.success) found.push(parsed.data);
          }
          await cipher.assertLive();
          return Object.freeze(found);
        } finally {
          await cipher.close();
        }
      });
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return Object.freeze([]);
      throw error;
    }
  }

  /**
   * Plan 2026-10-30 W3-3: what the run's web step kept (0132's identity.read_web_evidence), opened under the run's key
   * inside the caller's content lease and shaped by ./web-sources.ts; null when it kept no search (every answer before
   * R22, Free, the setting off), so such an answer reads exactly as before. Only what is served is opened: each page's
   * address, title and date, reader 1's line and each checked extract; never a search's words, a page's text or a grade.
   * W3-6: the planner's per-path decision (0134's identity.read_web_plan) comes too, each NO_SEARCH_PLANNED reason opened
   * under the same lease, so NO_SEARCH_PLANNED, NOT_ON_PLAN and SWITCHED_OFF reach the page; and each path is named by
   * its root node id in force (core.map_position, 0119's re-points), a path whose answer has no root yet left out.
   */
  async #readServedWeb(runId: string): Promise<ServedWeb | null> {
    const repository = new PostgresWebEvidenceRepository(this.pool);
    const [stored, plan, shownQuotes] = await Promise.all([repository.read(runId), repository.readPlanStatuses(runId),
      new PostgresPassageRetentionRepository(this.pool).readShownQuotes(runId)]);
    if ((stored === null || stored.searches.length === 0) && (plan === null || plan.length === 0)) return null;
    // V4 start step, Task 58: a path debate stores and serves its web paths by path id ("b1", …), the position everywhere on it; the map's
    // roots in force name an R22 debate's.
    const pathIds = await postgresBranchReadPorts(this.pool).readStartPathIds(runId);
    const roots = pathIds !== null ? webPathRootsOfBranches(pathIds) : webPathRootsOf(await readMapRootsInForce(this.pool, runId));
    const cipher = await prepareLeasedContentEncryptionForRun(this.pool, runId);
    try {
      const open = (carrier: (typeof WEB_EVIDENCE_CARRIERS)[keyof typeof WEB_EVIDENCE_CARRIERS] | typeof WEB_PLAN_CARRIER | typeof WEB_SHOWN_QUOTE_CARRIER, id: string,
        envelope: CryptoEnvelope | null): unknown => decryptLeasedContentForRun<unknown>(cipher, carrier, id, envelope, null);
      const planRefs = (plan ?? []).map((decided) => decided.pathRef);
      const served = webPathsAtRoots(serveWebEvidence({
        evidence: stored === null ? null : digPicksAtMapPaths({
          searches: stored.searches.map((search) => ({ searchId: search.search_id, pathRef: search.path_ref, outcome: search.outcome })),
          pages: stored.pages.map((page) => ({ pageId: page.page_id, searchId: page.search_id, rank: page.rank,
            readDepth: page.read_depth, about: open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content) })),
          readings: stored.readings.map((reading) => ({ pageId: reading.page_id, reader: reading.reader, outcome: reading.outcome,
            line: reading.reader === 1 && reading.outcome === "READ"
              ? open(WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content) : null })),
          // Decision 7: the shown quotes outlive the passages; an extract with none yet (a runner stopped between the two) is cut on serving.
          extracts: [...(shownQuotes ?? []).map((quote) => ({ pageId: quote.page_id, pathRef: quote.path_ref, label: quote.label,
            quote: open(WEB_SHOWN_QUOTE_CARRIER, quote.extract_id, quote.content) })),
          ...stored.extracts.filter((extract) => !(shownQuotes ?? []).some((quote) => quote.extract_id === extract.extract_id))
            .map((extract) => ({ pageId: extract.page_id, pathRef: extract.path_ref, label: extract.label,
              quote: open(WEB_EVIDENCE_CARRIERS.extract, extract.extract_id, extract.content) }))],
          picks: stored.picks.map((pick) => ({ pathRef: pick.path_ref, rank: pick.rank, pageId: pick.page_id })),
          researched: stored.researched.map((chosen) => ({ pageId: chosen.page_id, pathRef: chosen.path_ref, outcome: chosen.outcome }))
        }, planRefs),
        plan: (plan ?? []).map((decided) => ({ pathId: decided.pathRef, status: decided.status,
          reason: decided.status === "NO_SEARCH_PLANNED" ? webPlanReasonOf(open(WEB_PLAN_CARRIER, decided.pathRef, decided.reason)) : null }))
      }), roots);
      // The AI's suggestions on this debate's paths, when it is a dig whose checked rewrite carries them in its sealed text (a row
      // that carries none has them in the suggestions store, read with the answer and offered in place of these), and the readers'
      // "still worth looking into" lines from each pack (code's kind; a wiped pack has none).
      const own = (await new PostgresDigModelRunnerRepository(this.pool).readPathRewrites(runId))?.own ?? null;
      const rewriteOpened = own === null || own.rewrite_id === null || own.content === null || own.content === undefined ? null
        : decryptLeasedContentForRun<unknown>(cipher, PATH_REWRITE_CARRIER, own.rewrite_id, own.content as CryptoEnvelope, null);
      const leadsOf = new Map<string, readonly string[]>();
      for (const [root, leads] of (stored?.packs ?? []).flatMap((pack): (readonly [string, readonly string[]])[] => {
        const root = roots.get(isDigPickPathRef(pack.path_ref) ? planRefs[0] ?? "" : pack.path_ref);
        return root === undefined || pack.content === null ? [] : [[root, digLeadsOfPack(open(WEB_EVIDENCE_CARRIERS.pack, pack.pack_id, pack.content))]];
      })) leadsOf.set(root, [...(leadsOf.get(root) ?? []), ...leads]);
      await cipher.assertLive();
      return served === null ? null : { ...served, web: { paths: served.web.paths.map((path) => ({ ...path,
        suggestions: [...digSuggestionsOf(rewriteOpened, path.position_ref),
          ...digLeadSuggestions(runId, path.position_ref, leadsOf.get(path.position_ref) ?? [])] })) } };
    } finally {
      await cipher.close();
    }
  }

  /**
   * V4 start step, Task 58b (Task 53b's rule, spec §4.3: the served answer is the same whichever path finishes first). Each path of a path
   * debate saves in its own order, so created_at_seq across paths follows which path finished first: its nodes are served path by path in
   * the order its branches list them, and its edges after their source nodes (./path-order.ts). Ids and codes only (0159's path ids,
   * 0160's roots in force, each live node's parent), read under the caller's lease. Null on every R22 and v1 debate (no paths: one read
   * of the ids), and on a path debate with no root in force: their nodes and edges keep the SQL's created_at_seq order.
   */
  async #pathPlacesOf(runId: string): Promise<ReadonlyMap<string, number> | null> {
    const ports = postgresBranchReadPorts(this.pool);
    const pathIds = await ports.readStartPathIds(runId);
    if (pathIds === null) return null;
    const rootOf = new Map((await ports.readPathRoots(runId)).filter((root) => !root.stale)
      .map((root) => [root.pathId as string, root.rootNodeId] as const));
    const roots = pathIds.flatMap((pathId) => rootOf.get(pathId) ?? []);
    if (roots.length === 0) return null;
    const nodes = await this.pool.query<{ node_id: string; parent_node_id: string | null }>(
      `SELECT node_id::text AS node_id, parent_node_id::text AS parent_node_id FROM core.node
        WHERE run_id = $1 AND generation_status <> 'stale' ORDER BY created_at_seq`, [runId]);
    return pathNodePlacesOf(nodes.rows.map((row) => ({ nodeId: row.node_id, parentNodeId: row.parent_node_id })), roots);
  }

  /**
   * Reclaim resume (migration 0119): nodes a later copy set aside ('stale'), and their edges, are not the answer's.
   * Task 58b: `pathPlaces` is the caller's read of #pathPlacesOf (absent: read here).
   */
  private async readEdgesForRun(runId: string, pathPlaces?: ReadonlyMap<string, number> | null): Promise<Edge[]> {
    const result = await this.pool.query<{
      edge_id: string;
      source_node_id: string;
      source_child_kind: string | null;
      target_kind: "NODE" | "EDGE";
      target_ref: string;
      polarity: "support" | "attack";
      strength: number | null;
      magnitude_status: "MEASURED" | "UNKNOWN";
      strength_source: string;
      provenance_ref: string;
    }>(
      `SELECT edge.edge_id, edge.source_node_id, source.child_kind AS source_child_kind,
              edge.target_kind, coalesce(edge.target_node_id, edge.target_edge_id)::text AS target_ref,
              edge.polarity, edge.strength, edge.magnitude_status, edge.strength_source,
              edge.provenance_ref::text
       FROM core.edge AS edge
       JOIN core.node AS source ON source.node_id = edge.source_node_id AND source.run_id = edge.run_id
       LEFT JOIN core.node AS target
         ON edge.target_kind = 'NODE' AND target.node_id = edge.target_node_id AND target.run_id = edge.run_id
       WHERE edge.run_id = $1 AND source.generation_status <> 'stale'
         AND (edge.target_kind <> 'NODE' OR target.generation_status <> 'stale')
       ORDER BY edge.created_at_seq`,
      [runId]
    );
    // Task 58b: a path debate's edges after their source nodes, in the nodes' served order; R22 and v1 keep the SQL's order.
    const places = pathPlaces === undefined ? await this.#pathPlacesOf(runId) : pathPlaces;
    const rows = places === null ? result.rows : inPathOrder(result.rows, (edge) => edge.source_node_id, places);
    return rows.map((edge) => projectServeEdge({
      edgeId: edge.edge_id,
      sourceNodeId: edge.source_node_id,
      sourceChildKind: edge.source_child_kind,
      targetKind: edge.target_kind,
      targetRef: edge.target_ref,
      polarity: edge.polarity,
      strength: edge.strength === null ? null : Number(edge.strength),
      magnitudeStatus: edge.magnitude_status,
      strengthSource: edge.strength_source,
      provenanceRef: edge.provenance_ref
    }));
  }

  /**
   * Reclaim resume (migration 0119): nodes a later copy set aside ('stale'), and their edges, are not the answer's.
   * Task 58b: `pathPlaces` is the caller's read of #pathPlacesOf (absent: read here, under this lease).
   */
  private async readNodesForRun(runId: string, answerId?: string, answerVersion?: number,
    pathPlaces?: ReadonlyMap<string, number> | null): Promise<Node[]> {
    return withRunContentLease(this.pool,[runId],async () => {
    const result = await this.pool.query<{
      node_id: string;
      claim_text: string;
      node_content_ciphertext: CryptoEnvelope | null;
      way_of_knowing: Node["way_of_knowing"];
      provenance_ref: string;
      maker: string | null;
      model_id: string | null;
      model_version: string | null;
      provider: string | null;
      provider_ref: string | null;
      // T6 r4: `review.outcome` from `ledger.node_review` — the reviewer's own
      // verdict, whose CHECK admits all three outcomes. NOT the condition-mark
      // disclosure column narrowed below; see `StoredNodeReviewOutcome`.
      review_outcome: StoredNodeReviewOutcome | null;
      review_reasons: string[] | null;
      node_review_id: string | null;
      review_content_ciphertext: CryptoEnvelope | null;
      review_provenance_ref: string | null;
      reviewer_maker: string | null;
      reviewer_model_id: string | null;
      reviewer_model_version: string | null;
      reviewer_provider: string | null;
      reviewer_provider_ref: string | null;
      locator: string | null;
      tau: number;
      strength: number | null;
      base_number_kind: string;
      base_source_ref: string;
      base_producer: string;
      base_replay_handle: string;
      base_provenance_ref: string;
      final_number_kind: string | null;
      final_source_ref: string | null;
      final_producer: string | null;
      final_replay_handle: string | null;
      final_provenance_ref: string | null;
      disagreement: Readonly<Record<string, unknown>> | null;
      defeater_refs: string[];
      check_status: "PASS" | "FAIL" | "NOT_SAMPLED";
      relevant_as_of: Date;
    }>(
      `SELECT node.node_id, node.claim_text,
              node.content_ciphertext AS node_content_ciphertext, node.way_of_knowing,
              node.provenance_ref::text, artifact.maker, artifact.model_id,
              artifact.model_version, artifact.provider, artifact.provider_ref,
              review.outcome AS review_outcome, review.reasons AS review_reasons,
              review.node_review_id, review.content_ciphertext AS review_content_ciphertext,
              review.review_raw_artifact_ref::text AS review_provenance_ref,
              review_artifact.maker AS reviewer_maker,
              review_artifact.model_id AS reviewer_model_id,
              review_artifact.model_version AS reviewer_model_version,
              review_artifact.provider AS reviewer_provider,
              review_artifact.provider_ref AS reviewer_provider_ref,
              node.locator, judgement.tau,
              judgement.number_kind AS base_number_kind, judgement.source_ref AS base_source_ref,
              judgement.producer AS base_producer, judgement.replay_handle AS base_replay_handle,
              judgement.reduced_judgement_id::text AS base_provenance_ref,
              judgement.disagreement,
              strength.strength, strength.number_kind AS final_number_kind, strength.source_ref AS final_source_ref,
              strength.producer AS final_producer, strength.replay_handle AS final_replay_handle,
              strength.propagation_run_id::text AS final_provenance_ref, restatement.check_status,
              node.relevant_as_of,
              ARRAY(
                SELECT incoming.source_node_id::text FROM core.edge AS incoming
                JOIN core.node AS defeater ON defeater.node_id=incoming.source_node_id
                WHERE incoming.run_id=node.run_id AND incoming.target_kind='NODE'
                  AND incoming.target_node_id=node.node_id AND incoming.polarity='attack'
                  AND defeater.child_kind='defeater' AND defeater.generation_status <> 'stale'
                ORDER BY incoming.created_at_seq
              ) AS defeater_refs
       FROM core.node AS node
       LEFT JOIN ledger.raw_artifact AS artifact
         ON artifact.raw_artifact_id = node.provenance_ref
       LEFT JOIN LATERAL (
         SELECT node_review_id,outcome,reasons,review_raw_artifact_ref,content_ciphertext
         FROM ledger.node_review
         WHERE node_id = node.node_id ORDER BY at_seq DESC LIMIT 1
       ) AS review ON true
       LEFT JOIN ledger.raw_artifact AS review_artifact
         ON review_artifact.raw_artifact_id = review.review_raw_artifact_ref
       JOIN LATERAL (
         SELECT reduced_judgement_id, tau, number_kind, source_ref, producer, replay_handle, disagreement FROM ledger.reduced_judgement
         WHERE node_id = node.node_id ORDER BY at_seq DESC LIMIT 1
       ) AS judgement ON true
       LEFT JOIN LATERAL (
         SELECT record.* FROM ledger.node_strength_record AS record
         JOIN ledger.propagation_run AS propagation
           ON propagation.propagation_run_id = record.propagation_run_id
         WHERE record.node_id = node.node_id ORDER BY propagation.at_seq DESC LIMIT 1
       ) AS strength ON true
       JOIN LATERAL (
         SELECT check_status FROM core.stranger_restatement
         WHERE subject_kind = 'node' AND subject_id = node.node_id ORDER BY at_seq DESC LIMIT 1
       ) AS restatement ON true
       WHERE node.run_id = $1 AND node.generation_status <> 'stale' ORDER BY node.created_at_seq`,
      [runId]
    );
    // Task 58b: a path debate's nodes path by path (./path-order.ts); R22 and v1 keep the SQL's created_at_seq order.
    const places = pathPlaces === undefined ? await this.#pathPlacesOf(runId) : pathPlaces;
    const rows = places === null ? result.rows : inPathOrder(result.rows, (row) => row.node_id, places);
    const markLinks = answerId === undefined || answerVersion === undefined
      ? []
      : (await this.pool.query<{ node_id: string; mark: string }>(
        `SELECT link.node_id::text, mark.mark
         FROM serve.condition_mark AS mark
         JOIN serve.condition_mark_node AS link
           ON link.condition_mark_id = mark.condition_mark_id
         WHERE mark.answer_id = $1 AND mark.answer_version = $2
         ORDER BY mark.at_seq, link.node_id`,
        [answerId, answerVersion]
      )).rows;
    const marksByNode = projectConditionMarksByNode(
      rows.map((row) => row.node_id),
      markLinks.map((link) => ({ nodeId: link.node_id, mark: link.mark }))
    );
    return Promise.all(rows.map(async (row) => {
      const [staleness, nodeContent, reviewContent] = await Promise.all([
        this.#liveness.readSubjectStaleness({
          runId,
          subjectKind: "NODE",
          subjectRef: row.node_id,
          relevantAsOf: row.relevant_as_of
        }),
        decryptContentForRun<{ claimText: string }>(
          this.pool, runId, "core.node", row.node_id, row.node_content_ciphertext,
          { claimText: row.claim_text }
        ),
        row.node_review_id === null
          ? Promise.resolve({ reasons: row.review_reasons })
          : decryptContentForRun<{ reasons: string[] }>(
            this.pool, runId, "ledger.node_review", row.node_review_id,
            row.review_content_ciphertext, { reasons: row.review_reasons ?? [] }
          )
      ]);
      return {
      node_id: row.node_id,
      claim: nodeContent.claimText,
      way_of_knowing: row.way_of_knowing,
      base_score: {
        value: Number(row.tau),
        kind: row.base_number_kind,
        source: row.base_source_ref,
        producer: row.base_producer,
        provenance_ref: row.base_provenance_ref,
        replay_handle: row.base_replay_handle
      },
      final_strength: row.strength === null
        || row.final_number_kind === null
        || row.final_source_ref === null
        || row.final_producer === null
        || row.final_provenance_ref === null
        || row.final_replay_handle === null
        ? null
        : {
            value: Number(row.strength),
            kind: row.final_number_kind,
            source: row.final_source_ref,
            producer: row.final_producer,
            provenance_ref: row.final_provenance_ref,
            replay_handle: row.final_replay_handle
          },
      provenance_ref: row.provenance_ref,
      maker_lineage: projectNodeMakerLineage(row),
      review: row.review_outcome === null || row.review_reasons === null || row.review_provenance_ref === null
        ? null
        : {
            outcome: row.review_outcome,
            reasons: reviewContent.reasons ?? [],
            provenance_ref: row.review_provenance_ref,
            reviewer_lineage: projectNodeMakerLineage({
              maker: row.reviewer_maker,
              model_id: row.reviewer_model_id,
              model_version: row.reviewer_model_version,
              provider: row.reviewer_provider,
              provider_ref: row.reviewer_provider_ref
            })!
          },
      locator: row.locator,
      stranger_restatement: { check_status: row.check_status },
      defeater_refs: row.defeater_refs,
      defeater_exhaustion_marked: (marksByNode.get(row.node_id) ?? []).includes("UNFALSIFIED-AFTER-ROTATION"),
      disagreement: row.disagreement,
      condition_marks: [...(marksByNode.get(row.node_id) ?? [])],
      abstention: null,
      staleness_state: staleness.state,
      relevant_as_of: staleness.relevantAsOf
      };
    }));
    });
  }
}
