import type { AbstentionKind, Answer, ConditionMark, StalenessState } from "@debateai/contract";
import { RUN_LEVEL_SPEND_STOP_CODES } from "@debateai/kernel";
import debateChromeEnglish from "../../messages/en/debateChrome.json" with { type: "json" };
import { t, type MessageCatalog } from "../i18n/translate.js";
import type { LiveVerdictState } from "../types.js";

export function riskTierSourceLabel(
  source: Answer["tier_source"],
  catalog: MessageCatalog = debateChromeEnglish
): string {
  switch (source) {
    case "ASKER": return t(catalog, "debateChrome.riskTier.chosenByAsker");
    case "MACHINE_DEFAULT": return t(catalog, "debateChrome.riskTier.machineDefault");
    case "DEPLOYMENT_POLICY": return t(catalog, "debateChrome.riskTier.deploymentPolicy");
  }
}

/**
 * UI-01: human labels for V3's closed honesty vocabularies, ported from the
 * S14 reading surface (web/lib/v3Presentation.ts) so no honesty surface is
 * lost in the restored V2 workspace. The switch is exhaustive over the
 * kernel vocabulary — a new mark fails typecheck here, never silently
 * renders unnamed.
 */
export function conditionMarkLabel(
  mark: ConditionMark,
  catalog: MessageCatalog = debateChromeEnglish
): string {
  switch (mark) {
    case "UNINSTRUMENTED": return t(catalog, "debateChrome.condition.uninstrumented");
    case "UNFALSIFIED-AFTER-ROTATION": return t(catalog, "debateChrome.condition.unfalsifiedAfterRotation");
    case "SKIPPED-BY-BUDGET": return t(catalog, "debateChrome.condition.skippedByBudget");
    // Round 3: the bare mark names no cause; its record words the cause (conditionRecordLabel).
    case "ENVELOPE_EXHAUSTED": return t(catalog, "debateChrome.condition.endedEarly");
    case "LEVERAGE_UNRESOLVED": return t(catalog, "debateChrome.condition.leverageUnresolved");
    case "BRANCH-FROZEN-LOW-LEVERAGE": return t(catalog, "debateChrome.condition.branchFrozenLowLeverage");
    case "DEGRADED-DIVERSITY": return t(catalog, "debateChrome.condition.degradedDiversity");
    case "BACKUP-MODEL-USED": return t(catalog, "debateChrome.condition.backupModelUsed");
    case "SINGLE-LINEAGE": return t(catalog, "debateChrome.condition.singleLineage");
    case "CRITIQUE-UNAVAILABLE": return t(catalog, "debateChrome.condition.critiqueUnavailable");
    case "PANEL-PARTIAL": return t(catalog, "debateChrome.condition.panelPartial");
    case "PANEL-DEGRADED-SINGLE-VOICE": return t(catalog, "debateChrome.condition.panelDegradedSingleVoice");
    case "VERDICT-JUDGE-MISSING": return t(catalog, "debateChrome.condition.verdictJudgeMissing");
    case "VERDICT-JUDGES-UNAVAILABLE": return t(catalog, "debateChrome.condition.verdictJudgesUnavailable");
    case "VERDICT-VOTES-IGNORED": return t(catalog, "debateChrome.condition.verdictVotesIgnored");
    case "UNASSESSED-AT-REDUCED-WEIGHT": return t(catalog, "debateChrome.condition.unassessedAtReducedWeight");
    case "MAP_ANGLES_FALLBACK": return t(catalog, "debateChrome.condition.mapAnglesFallback");
    case "MAP_MERGE_FALLBACK": return t(catalog, "debateChrome.condition.mapMergeFallback");
    case "MAP_CHOOSE_FALLBACK": return t(catalog, "debateChrome.condition.mapChooseFallback");
    case "MAP_UNAVAILABLE_TODAYS_OPENING": return t(catalog, "debateChrome.condition.mapUnavailable");
    case "ANSWERS_FILLED": return t(catalog, "debateChrome.condition.answersFilled");
    case "CHOOSE_QUOTA_FILLED": return t(catalog, "debateChrome.condition.chooseQuotaFilled");
    case "MAP_CHECK_UNAVAILABLE": return t(catalog, "debateChrome.condition.mapCheckUnavailable");
    case "MAP_ANSWER_REPLACED": return t(catalog, "debateChrome.condition.mapAnswerReplaced");
    case "MAP_ANSWER_DROPPED": return t(catalog, "debateChrome.condition.mapAnswerDropped");
    case "MAP_ANSWER_KEPT_UNCHECKED": return t(catalog, "debateChrome.condition.mapAnswerKeptUnchecked");
    case "PANEL-CLOSE-CALL-EXTENDED": return t(catalog, "debateChrome.condition.closeCallExtended");
    case "SCRUTINY-EXTENDED": return t(catalog, "debateChrome.condition.scrutinyExtended");
    case "AMBIGUOUS_ATTRIBUTION": return t(catalog, "debateChrome.condition.ambiguousAttribution");
    case "STALE": return t(catalog, "debateChrome.condition.stale");
    case "UNDER-REVIEW": return t(catalog, "debateChrome.condition.underReview");
    case "UNDER-EXPLORED": return t(catalog, "debateChrome.condition.underExplored");
    case "UNRESOLVED-TYPE-FALLBACK": return t(catalog, "debateChrome.condition.unresolvedTypeFallback");
    case "DEFECT": return t(catalog, "debateChrome.condition.defect");
    case "UNPRICED": return t(catalog, "debateChrome.condition.unpriced");
    case "UNADJUDICATED": return t(catalog, "debateChrome.condition.unadjudicated");
    case "UNCOVERED-SCOPE": return t(catalog, "debateChrome.condition.uncoveredScope");
    case "UNSERVED-MAKER-POSITION": return t(catalog, "debateChrome.condition.unservedMakerPosition");
    case "NON-COMPARABLE": return t(catalog, "debateChrome.condition.nonComparable");
    case "NOT_SAMPLED": return t(catalog, "debateChrome.condition.notSampled");
    case "OFF-SUBJECT-DOWNGRADE": return t(catalog, "debateChrome.condition.offSubjectDowngrade");
    case "WAY-OF-KNOWING-DOWNGRADED": return t(catalog, "debateChrome.condition.wayOfKnowingDowngraded");
    case "AMENDED-SEARCH": return t(catalog, "debateChrome.condition.amendedSearch");
    case "MISSING-NUMBER": return t(catalog, "debateChrome.condition.missingNumber");
    case "OWED-CHECK-UNEXECUTED": return t(catalog, "debateChrome.condition.owedCheckUnexecuted");
    case "SYNTHESIS-OBJECTION-STANDING": return t(catalog, "debateChrome.condition.synthesisObjectionStanding");
    case "DIGEST-COMPRESSED": return t(catalog, "debateChrome.condition.digestCompressed");
    case "DIGEST-CANNOT-EXIST": return t(catalog, "debateChrome.condition.digestCannotExist");
    case "PROTECTED-CORE-GUARD-RETIRED": return t(catalog, "debateChrome.condition.protectedCoreGuardRetired");
    case "HIDDEN-UNJUDGEABLE": return t(catalog, "debateChrome.condition.hiddenUnjudgeable");
    case "DERIVED-STANDING-UNREVIEWED": return t(catalog, "debateChrome.condition.derivedStandingUnreviewed");
    case "HIDDEN-LOW-SCORE": return t(catalog, "debateChrome.condition.hiddenLowScore");
    case "UNAUTHORED-BRANCH-HALTED": return t(catalog, "debateChrome.condition.unauthoredBranchHalted");
    case "LABEL-BASIS-INCOMPLETE": return t(catalog, "debateChrome.condition.labelBasisIncomplete");
  }
}

/**
 * Task M6 (M2 review carry): a panel a spend stop cut short. Since Task M2 the
 * runner names the stop code in the panel record's reason ("OpenAI:
 * PROVIDER_ERROR; RUN_COST_ENVELOPE_MONEY_REACHED"), because the members after
 * the stop never spoke. The runner's own remedy for the two panel marks ("Re-ask
 * to collect the assessments the failed panel members owed", "Re-ask when
 * another healthy maker can assess this node") does not fit such a panel: no
 * member failed, and a re-ask under the same stop stops the same way. The
 * honesty drawer then says, from the catalogue, why fewer models weighed the
 * point. Only the reason's code is read, from the kernel's one list of stops.
 *
 * "SERVICE" is a vendor that reports no usage (fix round 1): that is a problem
 * with an AI service, not the budget, so it is never worded as one. "BUDGET" is
 * every other stop (money, the attempt ceiling, the day's spend and a person's
 * allowance). Null for any other record, which keeps the runner's own remedy.
 */
export type PanelSpendStopKind = "BUDGET" | "SERVICE";

type MarkRecord = Pick<Answer["condition_mark_records"][number], "mark" | "reason">;

/**
 * The kind of spend stop a record's reason names (the runner writes the stop's
 * code there, alone or after member failures, `;`-separated), from the kernel's
 * one list: "SERVICE" for a vendor that reports no usage, "BUDGET" for money,
 * the attempt ceiling, the day's spend and a person's allowance; null when it
 * names none.
 */
function spendStopKindOfReason(reason: string): PanelSpendStopKind | null {
  const parts = reason.split(";").map((part) => part.trim());
  const stop = RUN_LEVEL_SPEND_STOP_CODES.find((code) => parts.includes(code));
  if (stop === undefined) return null;
  return stop === "PROVIDER_USAGE_UNREPORTED" ? "SERVICE" : "BUDGET";
}

export function panelSpendStopKind(record: MarkRecord): PanelSpendStopKind | null {
  if (record.mark !== "PANEL-PARTIAL" && record.mark !== "PANEL-DEGRADED-SINGLE-VOICE") return null;
  return spendStopKindOfReason(record.reason);
}

/**
 * B9 (paid-plans spec §2.4.1) — A LIFT PATH THAT IS THE OPERATOR'S ALONE. A
 * debate that rests on one lineage because the run owner's allowance was
 * reached is lifted by that person's window resetting or a larger plan. The
 * runner's remedy for it is English, names engine words ("maker positions") and
 * speaks of the run owner in the third person, so the reader's drawer never
 * prints it, in any language; it stays on the record for the operator. Every
 * other lift path is printed as it always was.
 */
export function liftPathIsOperatorOnly(record: MarkRecord): boolean {
  return record.mark === "SINGLE-LINEAGE" && record.reason === "PERSON_ALLOWANCE_REACHED";
}

/**
 * A condition mark as its own record says it (Task M6, fix rounds 2 and 3,
 * ruling R2). ENVELOPE_EXHAUSTED is minted with the same mark for every spend
 * stop, its stop code as the reason: a vendor that reports no usage is a
 * problem with an AI service (an operator told "budget" would raise the wrong
 * ceiling); money, the attempt ceiling and the day's spend are the budget. A
 * reason that names no stop, like the bare mark with no record at all (a public
 * snapshot carries none), names no cause: "Ended early". Every other mark keeps
 * its own words.
 */
export function conditionRecordLabel(record: MarkRecord, catalog: MessageCatalog): string {
  if (record.mark === "ENVELOPE_EXHAUSTED") {
    switch (spendStopKindOfReason(record.reason)) {
      case "SERVICE": return t(catalog, "debateChrome.condition.envelopeExhaustedService");
      case "BUDGET": return t(catalog, "debateChrome.condition.envelopeExhausted");
      case null: return t(catalog, "debateChrome.condition.endedEarly");
    }
  }
  return conditionMarkLabel(record.mark, catalog);
}

/** The reason codes a record's reason may lead with, and the fixed sentence each one gets. */
const REASON_CODE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  MONO_MAKER_RUN: "debateChrome.conditionReason.oneCompany",
  MONO_LINEAGE_DEPTH_NOT_EXPANDED: "debateChrome.conditionReason.notDeeper",
  RUN_COST_ENVELOPE_MONEY_REACHED: "debateChrome.conditionReason.spendingLimit",
  RUN_COST_ENVELOPE_EXHAUSTED: "debateChrome.conditionReason.callLimit",
  DAILY_COST_ENVELOPE_REACHED: "debateChrome.conditionReason.dayLimit",
  PERSON_ALLOWANCE_REACHED: "debateChrome.conditionReason.quotaUsed",
  PROVIDER_USAGE_UNREPORTED: "debateChrome.conditionReason.usageUnreported"
});

/** A panel seat's failure, as the runner writes it after the seat's name (`<seat>: TIMEOUT`), and its fixed sentence. */
const MEMBER_FAILURE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  TIMEOUT: "debateChrome.conditionReason.memberNoAnswer",
  PROVIDER_ERROR: "debateChrome.conditionReason.memberNoAnswer",
  CONSTRUCTION_ERROR: "debateChrome.conditionReason.memberNotAsked",
  UNCONFIGURED_FAMILY: "debateChrome.conditionReason.memberNotAsked",
  PARSE_FAILURE: "debateChrome.conditionReason.memberUnreadable",
  SCHEMA_FAILURE: "debateChrome.conditionReason.memberUnreadable",
  PRODUCER_GRADING_FORBIDDEN: "debateChrome.conditionReason.sameCompany"
});

const UNKNOWN_REASON_KEY = "debateChrome.conditionReason.unknown";

/** A code as the runner spells one: capitals, digits and underscores, starting with a capital. */
const LEADING_CODE = /^([A-Z][A-Z0-9_]*)(?::|$)/u;
const SEAT_FAILURE = /^[^:]+:\s*([A-Z][A-Z0-9_]*)(?![A-Za-z0-9_])/u;

/** The members a sat-out list names (`<ref>=<code>,<ref>=<code>`): only how many, never who. */
function namedMembers(part: string): number {
  return part.slice(part.indexOf(":") + 1).split(",").filter((entry) => entry.trim() !== "").length;
}

/** One part of a reason, as the catalogue key of its fixed sentence. */
function reasonPartKey(part: string): string {
  const leading = LEADING_CODE.exec(part)?.[1];
  if (leading === "RUN_PANEL_REVISED") {
    return namedMembers(part) > 1 ? "debateChrome.conditionReason.satOutSome" : "debateChrome.conditionReason.satOutOne";
  }
  if (leading === "CLAIM_PANEL_REVISED") {
    return namedMembers(part) > 1 ? "debateChrome.conditionReason.absentSome" : "debateChrome.conditionReason.absentOne";
  }
  if (leading !== undefined && Object.hasOwn(REASON_CODE_KEYS, leading)) return REASON_CODE_KEYS[leading]!;
  const seatFailure = SEAT_FAILURE.exec(part)?.[1];
  if (seatFailure !== undefined && Object.hasOwn(MEMBER_FAILURE_KEYS, seatFailure)) return MEMBER_FAILURE_KEYS[seatFailure]!;
  return UNKNOWN_REASON_KEY;
}

/**
 * A record's reason in plain words, one sentence a line. The reason itself is never shown to the person: the runner
 * writes engine text there, and some of it names a model or its maker (a member that sat out is
 * `RUN_PANEL_REVISED:<provider ref>=PROVIDER_BUSY`, one missing when the debate started `CLAIM_PANEL_REVISED:<provider
 * ref>=<code>`, a panel seat that failed `<maker>: PROVIDER_ERROR`, a position left unserved `<maker> position <id>`).
 * So the reason is only read for its codes (its parts are split at `|` and `;`), and each code the page knows has one
 * fixed sentence; a part with no code the page knows gets one plain sentence that names nothing. A sentence said twice
 * is shown once. The team's own pages read the stored record.
 */
export function conditionRecordReasonLines(record: Pick<MarkRecord, "reason">, catalog: MessageCatalog): readonly string[] {
  const keys = record.reason.split(/[|;]/u).map((part) => part.trim()).filter((part) => part !== "").map(reasonPartKey);
  return Object.freeze([...new Set((keys.length === 0 ? [UNKNOWN_REASON_KEY] : keys).map((key) => t(catalog, key)))]);
}

/**
 * A bare mark (an answer's or a node's list of marks) worded by the first
 * record of that mark in `records`, the answer's own; the mark's plain words
 * when there is none (a public snapshot carries no records).
 */
export function markLabelFromRecords(mark: ConditionMark, records: readonly MarkRecord[], catalog: MessageCatalog): string {
  const record = records.find((candidate) => candidate.mark === mark);
  return record === undefined ? conditionMarkLabel(mark, catalog) : conditionRecordLabel(record, catalog);
}

/**
 * T11 confirm-item 4 — the live banner's verdict vocabulary IS the engine's
 * own, lower-cased: V ruled "rename now" (D77 of 2026-09-18), declining the
 * goal's "accept the mapping now, rename later". The retired words came from
 * the older evidence gate and made the banner say something false about a
 * label derived from propagated strength alone.
 *
 * The switch is exhaustive over the engine's label union — a fifth state fails
 * typecheck here rather than rendering as an unnamed verdict.
 * R2 (ruling E8): SPLIT, "no majority", is the fourth state.
 */
export function liveVerdictState(
  label: NonNullable<Answer["verdict_state"]>
): LiveVerdictState {
  switch (label) {
    case "SUPPORTED": return "supported";
    case "CONTESTED": return "contested";
    case "UNSUPPORTED": return "unsupported";
    case "SPLIT": return "split";
  }
}

export function abstentionKindLabel(
  kind: AbstentionKind,
  catalog: MessageCatalog = debateChromeEnglish
): string {
  switch (kind) {
    case "not searched": return t(catalog, "debateChrome.abstention.notSearched");
    case "searched and found nothing": return t(catalog, "debateChrome.abstention.searchedFoundNothing");
    case "measured and inconclusive": return t(catalog, "debateChrome.abstention.measuredInconclusive");
    case "not runnable": return t(catalog, "debateChrome.abstention.notRunnable");
    case "a value choice": return t(catalog, "debateChrome.abstention.valueChoice");
  }
}

export type FreshnessItem = Readonly<{ subjectRef: string; state: StalenessState }>;

export function summarizeFreshness(items: readonly FreshnessItem[]):
  | Readonly<{ kind: "EMPTY"; items: readonly FreshnessItem[] }>
  | Readonly<{ kind: "UNIFORM"; state: StalenessState; items: readonly FreshnessItem[] }>
  | Readonly<{ kind: "MIXED"; items: readonly FreshnessItem[] }> {
  const frozen = Object.freeze(items.map((item) => Object.freeze({ ...item })));
  if (frozen.length === 0) return { kind: "EMPTY", items: frozen };
  const first = frozen[0]!.state;
  return frozen.every((item) => item.state === first)
    ? { kind: "UNIFORM", state: first, items: frozen }
    : { kind: "MIXED", items: frozen };
}
