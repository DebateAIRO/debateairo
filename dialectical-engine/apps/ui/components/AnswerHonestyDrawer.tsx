"use client";

import { Fragment, useEffect, useRef } from "react";
import type { Answer, ExecutionLedgerDigest, Inspection, InvestigationGap } from "@debateai/contract";
import { DEBATE_SHAPE_MARKS, ENGINE_MARKS } from "@debateai/kernel";
import type { LiveRunState } from "@/lib/v3/liveEvents";
import type { AnswerExport } from "@/lib/v3/answerExport";
import { unrepresentedEdges } from "@/lib/v3/adapter";
import {
  abstentionKindLabel,
  conditionMarkLabel,
  conditionRecordLabel,
  conditionRecordReasonLines,
  liftPathIsOperatorOnly,
  markLabelFromRecords,
  panelSpendStopKind,
  riskTierSourceLabel,
  summarizeFreshness,
  type PanelSpendStopKind
} from "@/lib/v3/labels";
import { ModelMetaLine } from "@/components/ModelPresentation";
import { modelAssignmentJobs } from "@/lib/modelStrength";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { storyLabelWords } from "@/lib/v3/storyWords";
import { labelOfAnswer } from "@/lib/v4/trust";
import miscEnglish from "@/messages/en/misc.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import composeEnglish from "@/messages/en/compose.json";
import publicEnglish from "@/messages/en/public.json";
import { useDialogSurface } from "@/components/dialogSurface";
import { focusIsLost } from "@/lib/focusGuard";
import { useDebateTextLang } from "@/components/debateTextLang";
import { I, Note, State, Tile, cx } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";

/** A catalogue line that joins its parts with " · " (the design writes no middle dots): its parts, side by side. */
function Parts({ text, className }: { text: string; className?: string }) {
  return (
    <p className={cx("cl-parts", className)}>
      {text.split(/\s+·\s+/u).map((part, index) => <span key={index}>{part}</span>)}
    </p>
  );
}

/**
 * UI-01 honesty surface (additive, V2 drawer vocabulary). V2's workspace has
 * no home for V3's typed honesty — condition marks, abstention, freshness,
 * cost envelope, replay/inspection handles, the execution-ledger digest — and
 * the ticket's hard law is that none of it may be dropped. This drawer is the
 * S14 reading surface re-housed inside V2's own drawer design; it renders
 * only values the contract actually served, and typed absence otherwise.
 */

/**
 * Debate shape P2c (ruling C-DRAWER): the twelve shape marks (R3 added the answer check's four) show only their words here. Their
 * records' scope, subject (a run id, `<run>:<n>`, or a node id), reason code (`MAP_MERGE_FALLBACK:MERGE`,
 * `SCRUTINY_EXTENDED:3`) and lift path are engine internals, and their chips carry no raw mark as a tooltip.
 * R2a (Ruling W1): engine 2's four marks are label-only the same way — an UNASSESSED-AT-REDUCED-WEIGHT
 * record's reason (`UNASSESSED_AT_REDUCED_WEIGHT:<weight>`) and node id never reach the reader.
 */
const SHAPE_MARKS: ReadonlySet<string> = new Set<string>([...DEBATE_SHAPE_MARKS, ...ENGINE_MARKS]);

/**
 * Debate shape P2c, ruling C-ONCE: a shape mark's record shows its label only (C-DRAWER), and the runner writes one
 * record per scrutinised node or map mark occurrence, so the same line would repeat once per record — a count by
 * another name. Each shape mark keeps its first record; every other record keeps its own line, as today.
 */
function shapeMarksOnce<T extends Readonly<{ mark: string }>>(records: readonly T[]): readonly T[] {
  const shown = new Set<string>();
  return records.filter((record) => {
    if (!SHAPE_MARKS.has(record.mark)) return true;
    if (shown.has(record.mark)) return false;
    shown.add(record.mark);
    return true;
  });
}

function labeledNumberLine(
  catalog: MessageCatalog,
  number: { value: number; source: string; replay_handle: string }
): string {
  return t(catalog, "misc.answerHonesty.numberLine", {
    value: number.value,
    source: number.source,
    replayHandle: number.replay_handle
  });
}

/**
 * The answer's limits in plain words (Task M6, M2 review carry). The section
 * measures the answer's spending and attempt limits; the raw state stays in
 * the chip's title. "Stayed within the limits" sits beside the mark "Stopped
 * exploring early to stay within budget" without contradicting it: the debate
 * stopped early precisely so that it would.
 */
function limitsStateWords(state: Answer["cost_envelope"]["state"], catalog: MessageCatalog): string {
  switch (state) {
    case "WITHIN": return t(catalog, "misc.answerHonesty.limitsWithin");
    case "ENRICHMENT_SKIPPED": return t(catalog, "misc.answerHonesty.limitsSkippedChecks");
    case "EXHAUSTED": return t(catalog, "misc.answerHonesty.limitsReached");
  }
}

/** Why fewer models weighed a point a spend stop cut short: the budget, or a problem with an AI service. */
function panelStoppedWords(kind: PanelSpendStopKind, catalog: MessageCatalog): string {
  switch (kind) {
    case "BUDGET": return t(catalog, "misc.answerHonesty.panelStoppedEarly");
    case "SERVICE": return t(catalog, "misc.answerHonesty.panelStoppedService");
  }
}

/**
 * S1b: the two BACKUP-MODEL-USED records the runner writes (apps/runner/src/run-seats.ts
 * BACKUP_MODEL_USED_WORDING), keyed by their fixed subjects. The engine's record text stays
 * English, like every other mark's record; only these two known records are worded at render
 * time, in the page's language. A reworded runner subject fails tests/unit/s1b-scorecard-catalogues.
 */
const BACKUP_RECORD_KEYS: Readonly<Record<string, Readonly<{ subject: string; reason: string; liftPath: string }>>> = Object.freeze({
  "Planned AI models": Object.freeze({
    subject: "misc.answerHonesty.backupRecord.standIn.subject",
    reason: "misc.answerHonesty.backupRecord.standIn.reason",
    liftPath: "misc.answerHonesty.backupRecord.standIn.liftPath"
  }),
  "Extra AI model": Object.freeze({
    subject: "misc.answerHonesty.backupRecord.usual.subject",
    reason: "misc.answerHonesty.backupRecord.usual.reason",
    liftPath: "misc.answerHonesty.backupRecord.usual.liftPath"
  })
});

function backupRecordKeysFor(record: { readonly mark: string; readonly subject_ref: string }) {
  return record.mark === "BACKUP-MODEL-USED" ? BACKUP_RECORD_KEYS[record.subject_ref] ?? null : null;
}

/** R2 honesty panel: an answer of the comparison, by its own statement (the node's claim), or nothing when it is gone. */
function comparisonStatement(answer: Answer, rootNodeId: string): string | null {
  return answer.nodes.find((node) => node.node_id === rootNodeId)?.claim ?? null;
}

type ComparisonEntry = NonNullable<Answer["judges_comparison"]>["answers"][number];

/**
 * Ruling W1 (R2b whole-branch review I1): answers the judges' count treated as the same answer, kept together in the
 * list's order (the count's order, the served answer's group first); a group's choices are shown as one count.
 */
function comparisonGroups(answers: readonly ComparisonEntry[]): readonly (readonly ComparisonEntry[])[] {
  const placed = new Set<string>();
  const groups: ComparisonEntry[][] = [];
  for (const entry of answers) {
    if (placed.has(entry.root_node_id)) continue;
    const members = [entry, ...answers.filter((other) => other !== entry && entry.same_answer_as.includes(other.root_node_id))];
    for (const member of members) placed.add(member.root_node_id);
    groups.push(members);
  }
  return groups;
}

/**
 * The receipt's parts that hold members of their own, with every member a debate's receipt was ever minted with that the page may name
 * (packages/register `computeStructuralCeilingBasis`, its retired formulas included). The server lets only the receipt's public parts
 * through, but each of them whole; a member not listed here (who attacked an end game, or a later one) is not printed.
 */
const PRINTED_BASIS_PARTS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["per_site_attempts", new Set(["judge", "organ", "panel_member", "cooldown_site", "cross_exchange_site"])],
  ["call_sites", new Set(["author", "panel", "reviewer", "serve"])],
  ["serve_leg", new Set(["composition_sites", "composition_sites_per_round", "post_compose_sites_per_run", "synthesis_loop_sites", "selected"])]
]);
const isWhole = (value: unknown): boolean => value !== null && typeof value === "object";

/** The receipt as the drawer prints it: its plain members, the parts above with the members listed, and never the end game's formula name. */
function pageBasis(basis: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(basis).flatMap(([key, value]): [string, unknown][] => {
    if (!isWhole(value)) return key === "formula_version" && typeof value === "string" && value.endsWith("-end-game") ? [] : [[key, value]];
    const printed = PRINTED_BASIS_PARTS.get(key);
    return printed === undefined ? []
      : [[key, Object.fromEntries(Object.entries(value as object).filter(([member, inner]) => printed.has(member) && !isWhole(inner)))]];
  }));
}

export function AnswerHonestyDrawer({
  answer,
  live,
  ledgerDigest,
  ledgerError,
  inspection,
  inspectionError,
  onShowInspection,
  onUnlinkMemory,
  actionState,
  investigationInput,
  onInvestigationInput,
  onRecordInvestigation,
  answerExport,
  token,
  onClose,
  catalog = miscEnglish,
  debateChromeCatalog = debateChromeEnglish,
  composeCatalog = composeEnglish,
  publicCatalog = publicEnglish,
  floorShown = false
}: {
  answer: Answer;
  live: LiveRunState;
  ledgerDigest: ExecutionLedgerDigest | null;
  ledgerError: string | null;
  inspection: Inspection | null;
  inspectionError: string | null;
  onShowInspection: () => void;
  onUnlinkMemory: () => void;
  actionState: string | null;
  investigationInput: Record<string, string>;
  onInvestigationInput: (gapRef: string, value: string) => void;
  onRecordInvestigation: (gap: InvestigationGap) => void;
  answerExport: AnswerExport;
  token: string | null;
  onClose: () => void;
  catalog?: MessageCatalog;
  /** The interface locale's `debateChrome` catalogue: risk-tier source, condition and abstention labels. */
  debateChromeCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: the projection that decides leftover edges. */
  composeCatalog?: MessageCatalog;
  /**
   * The interface locale's `public` catalogue: the verdict's label words (R2 B8, pre-flight PF-R2b4.8), the words the
   * story pill and the floor answer say on this page. The raw state stays only as a data attribute, never shown or spoken.
   */
  publicCatalog?: MessageCatalog;
  /**
   * The page shows this components-only answer's floor as its answer (spec
   * 2026-09-26 §14.4.4): the drawer keeps "Verdict unavailable", the true
   * record, and says in one line what the page shows instead.
   */
  floorShown?: boolean;
}) {
  const dialogRef = useDialogSurface<HTMLElement>(onClose);
  const { locale } = useChromeI18n();
  // The answer's own sentences (comparisons, objections, what would reverse it) take the debate's language.
  const textLang = useDebateTextLang();
  const freshness = summarizeFreshness(
    answer.nodes.map((node) => ({ subjectRef: node.node_id, state: node.staleness_state }))
  );
  const leftoverEdgeIds = new Set(unrepresentedEdges(answer, composeCatalog).map((edge) => edge.edge_id));
  const componentsOnly = answer.serve_state === "COMPONENTS_ONLY";
  // Keyboard audit 2026-11-12: "Unlink prior answer" can go with the refresh it caused, taking focus with it; its answer
  // is the status line at the drawer's foot, so focus goes there (only when nothing else holds it).
  const unlinkShown = answer.memory_disclosure !== null && answer.memory_disclosure.matched && answer.memory_disclosure.unlink.available;
  const actionStatus = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!unlinkShown && focusIsLost()) actionStatus.current?.focus();
  }, [unlinkShown]);

  const dialogName = t(catalog, "misc.answerHonesty.honestyAndProvenance");
  const comparison = answer.judges_comparison;
  const parts = (text: string, className = "sm t2") => <Parts text={text} className={className} />;

  return (
    <>
      <div className="scrim cl-over" data-drawer-scrim onClick={onClose} />
      <aside ref={dialogRef} tabIndex={-1} className="drawer cl-d" data-drawer-panel role="dialog" aria-modal aria-label={dialogName}>
        {/* A Tab stop of its own: the body is what scrolls (keyboard audit 2026-11-12). */}
        <div className="stack g24 cl-dBody" data-drawer-body tabIndex={0} role="region" aria-label={dialogName}>
          {/* We are telling you how the answer was made: the head's tile is blue. */}
          <header className="cl-dh">
            <Tile icon="shield" kind="tell" />
            <div className="stack g4 grow">
              <h2 className="h-sec">{dialogName}</h2>
            </div>
            <button type="button" className="ibtn bare" onClick={onClose} aria-label={t(catalog, "misc.answerHonesty.close")}>
              <I.x />
            </button>
          </header>

          <section className="stack g8" aria-label={t(catalog, "misc.answerHonesty.verdict")}>
            <h3 className="b">{t(catalog, "misc.answerHonesty.verdict")}</h3>
            <div className="row g12">
              {answer.verdict_state !== null ? (
                <span className="tag line" data-ai-generated="true" data-verdict-state={labelOfAnswer(answer, answer.verdict_state)}>
                  {storyLabelWords(labelOfAnswer(answer, answer.verdict_state), publicCatalog)}
                </span>
              ) : (
                parts(t(catalog, "misc.answerHonesty.verdictUnavailable", {
                  reason: answer.verdict_unavailable?.reason_ref ?? t(catalog, "misc.answerHonesty.noReasonRecorded")
                }))
              )}
              {answer.confidence_band !== null && answer.end_game?.unchecked !== true ? (
                <span className="sm t2" data-ai-generated="true">
                  {t(catalog, "misc.answerHonesty.confidenceBand", { band: answer.confidence_band })}
                </span>
              ) : null}
            </div>
            {answer.verdict_state === null && floorShown ? (
              <p className="sm t2">{t(catalog, "misc.answerHonesty.floorShown")}</p>
            ) : null}
            {answer.band_ceiling !== null ? parts(t(catalog, "misc.answerHonesty.bandCeiling", {
              label: answer.band_ceiling.label,
              lookedUp: answer.band_ceiling.basis.LOOKED_UP,
              ran: answer.band_ceiling.basis.RAN,
              reasoning: answer.band_ceiling.basis.REASONING,
              liftPath: answer.band_ceiling.lift_path
            })) : null}
          </section>

          {componentsOnly ? (
            <div role="alert">
              <Note kind="bad">{t(catalog, "misc.answerHonesty.componentsOnlyNotice")}</Note>
            </div>
          ) : null}

          {comparison !== undefined ? (
            // R2 (spec §4.4): how the comparing judges' choices fell. The case's strength is a bar, never a number.
            // Its spoken value is the strength sentence, never the number (ruling PF-R2b4.7 (b)). The design shows the
            // section's sentence; the counts and each answer's bar are in the fold under it.
            // OWNER WORDING — approve before switch-on: the eight misc.answerHonesty.comparison.* sentences (option 1;
            // sameAnswer and the group case of notCounted added by ruling W1) and the bar's spoken word (aria-valuetext).
            <section className="stack g4" aria-label={t(catalog, "misc.answerHonesty.comparison.title")}>
              <h3 className="b">{t(catalog, "misc.answerHonesty.comparison.title")}</h3>
              <p className="sm t2">{t(catalog, "misc.answerHonesty.comparison.intro")}</p>
              <div className="cl-folds cl-foldsIn">
                <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.comparison.strength")}</span>}>
                  <div className="stack g8">
                    <p className="sm t2">
                      {t(catalog, "misc.answerHonesty.comparison.counted", {
                        counted: comparison.judges_counted,
                        seated: comparison.judges_seated
                      })}
                    </p>
                    {comparison.judges_counted === 0 ? (
                      <p className="sm t2">{t(catalog, "misc.answerHonesty.comparison.noneCounted")}</p>
                    ) : comparison.judges_counted < comparison.judges_seated ? (
                      <p className="sm t2">{t(catalog, "misc.answerHonesty.comparison.notCounted")}</p>
                    ) : null}
                    <ul className="rows sm cl-recs">
                      {comparisonGroups(comparison.answers).map((group) => (
                        <li key={group[0]!.root_node_id} data-honesty-item>
                          {group.map((entry) => (
                            <Fragment key={entry.root_node_id}>
                              {comparisonStatement(answer, entry.root_node_id) === null ? null : (
                                <p className="b" {...textLang} data-ai-generated="true">{comparisonStatement(answer, entry.root_node_id)}</p>
                              )}
                              {entry.honest_score === null ? null : (
                                <meter
                                  className="cl-meter"
                                  min={0}
                                  max={1}
                                  value={entry.honest_score}
                                  aria-label={t(catalog, "misc.answerHonesty.comparison.strength")}
                                  aria-valuetext={t(catalog, "misc.answerHonesty.comparison.strength")}
                                />
                              )}
                            </Fragment>
                          ))}
                          {group.length > 1 ? (
                            <p className="t2">{t(catalog, "misc.answerHonesty.comparison.sameAnswer")}</p>
                          ) : null}
                          <p className="mut">
                            {t(catalog, "misc.answerHonesty.comparison.chosen", {
                              chose: group.reduce((sum, entry) => sum + entry.judges_chose, 0),
                              counted: comparison.judges_counted
                            })}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Fold>
              </div>
            </section>
          ) : null}

          {answer.residual_objections.length > 0 ? (
            <section className="stack g4" aria-label={t(catalog, "misc.answerHonesty.residualObjections")}>
              <h3 className="b">{t(catalog, "misc.answerHonesty.residualObjections")}</h3>
              {answer.residual_objections.map((objection) => (
                <p key={objection} className="sm t2" {...textLang} data-ai-generated="true">{objection}</p>
              ))}
            </section>
          ) : null}

          <section className="stack g4" aria-label={t(catalog, "misc.answerHonesty.costEnvelope")}>
            <h3 className="b">{t(catalog, "misc.answerHonesty.costEnvelope")}</h3>
            <p className="sm t2" title={answer.cost_envelope.state}>{limitsStateWords(answer.cost_envelope.state, catalog)}</p>
          </section>

          {/* A21.3 · owner decisions O1-O3: a plain list of the models chosen per debate job,
              named as the node badges name them. No seat, thinking level, share, strength,
              step-down or scorecard version; that detail stays in the JSON export.
              Final review I4: an answer with no assignment — every answer without a scorecard
              in force, and one whose pin could not be read — adds no section at all, so the
              legacy drawer is exactly what it was. */}
          {answer.model_assignment === undefined ? null : (
            <section className="stack g4" aria-label={t(catalog, "misc.answerHonesty.modelsChosen.title")} data-models-chosen>
              <h3 className="b">{t(catalog, "misc.answerHonesty.modelsChosen.title")}</h3>
              <dl className="rows sm">
                {modelAssignmentJobs(answer.model_assignment).map((job) => (
                  <div key={job.role} className="cl-job" data-job={job.role}>
                    <dt className="t2">{t(catalog, job.labelKey)}</dt>
                    {job.noteKey !== null ? (
                      <dd className="cl-jobNote">{t(catalog, job.noteKey)}</dd>
                    ) : (
                      <dd>
                        {job.models.map((model) => (
                          <ModelMetaLine
                            key={JSON.stringify([model.maker, model.modelId])}
                            modelId={model.modelId}
                            maker={model.maker}
                            className="cl-mName"
                            catalog={catalog}
                            composeCatalog={composeCatalog}
                          />
                        ))}
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
              <p className="sm mut">{t(catalog, "misc.answerHonesty.modelsChosen.standIn")}</p>
            </section>
          )}

          {/* The technical record, one fold a section (the design's `RECORD`): each shows only when it has something,
              as before, except the ones that always say what they hold. */}
          <div className="cl-folds">
            <section aria-label={t(catalog, "misc.answerHonesty.answerState")}>
              <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.answerState")}</span>}>
                <div className="stack g4">
                  <p className="sm t2 cl-parts">
                    <span>{t(catalog, "misc.answerHonesty.terminalValue", { terminal: answer.terminal })}</span>
                    <span>{t(catalog, "misc.answerHonesty.serveValue", { serve: answer.serve_state })}</span>
                    <span>{t(catalog, "misc.answerHonesty.conformanceValue", { conformance: answer.conformance_outcome })}</span>
                  </p>
                  {parts(t(catalog, "misc.answerHonesty.riskTierLine", {
                    riskTier: answer.risk_tier,
                    source: riskTierSourceLabel(answer.tier_source, debateChromeCatalog),
                    provenanceRef: answer.tier_provenance_ref
                  }))}
                  {parts(t(catalog, "misc.answerHonesty.freshnessLine", {
                    asOf: answer.as_of,
                    freshness: answer.staleness_state,
                    relevantAsOf: answer.relevant_as_of
                  }))}
                  {parts(t(catalog, "misc.answerHonesty.liveStreamLine", {
                    runPhase: live.runPhase,
                    servePhase: live.servePhase
                  }))}
                  <p className="sm mut">{t(catalog, "misc.answerHonesty.handle", { handle: answer.inspection_handle })}</p>
                </div>
              </Fold>
            </section>

            <section aria-label={t(catalog, "misc.answerHonesty.conditionMarks")}>
              <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.conditionMarks")}</span>}>
                <div className="stack g8">
                  {answer.condition_marks.length === 0 ? (
                    <p className="sm t2">{t(catalog, "misc.answerHonesty.noConditionMarks")}</p>
                  ) : (
                    <div className="cl-chips">
                      {answer.condition_marks.map((mark) => (
                        <span key={mark} className="tag" data-mark-chip title={SHAPE_MARKS.has(mark) ? undefined : mark}>
                          {markLabelFromRecords(mark, answer.condition_mark_records, debateChromeCatalog)}
                        </span>
                      ))}
                    </div>
                  )}
                  {answer.condition_mark_records.length > 0 ? (
                    <ul className="rows sm cl-recs" aria-label={t(catalog, "misc.answerHonesty.namedConditionMarks")}>
                      {shapeMarksOnce(answer.condition_mark_records).map((record) => {
                        // S1b: the runner's two BACKUP-MODEL-USED records in the page's language. Every other
                        // record's reason is never printed as the engine wrote it (it can name a model or its
                        // maker): its codes are worded by fixed sentences (conditionRecordReasonLines).
                        if (SHAPE_MARKS.has(record.mark)) {
                          // Debate shape P2c (ruling C-DRAWER): the label only. No scope, run or node id, reason code or lift path.
                          return (
                            <li key={`${record.mark}:${record.subject_ref}`} data-honesty-item>
                              <p className="b">{conditionRecordLabel(record, debateChromeCatalog)}</p>
                            </li>
                          );
                        }
                        const backupKeys = backupRecordKeysFor(record);
                        return (
                          <li key={`${record.mark}:${record.subject_ref}`} data-honesty-item>
                            <p className="cl-parts">
                              <span className="b">{conditionRecordLabel(record, debateChromeCatalog)}</span>
                              <span className="mut">{record.scope}</span>
                              <span className="mut">{backupKeys === null ? record.subject_ref : t(catalog, backupKeys.subject)}</span>
                            </p>
                            {backupKeys === null
                              ? conditionRecordReasonLines(record, debateChromeCatalog).map((line) => (
                                  <p key={line} className="t2" data-record-reason>{line}</p>
                                ))
                              : <p className="t2">{t(catalog, backupKeys.reason)}</p>}
                            {panelSpendStopKind(record) !== null ? (
                              // A panel a spend stop cut short: the runner's remedy blames failed members (M2 carry).
                              <p className="t2">{panelStoppedWords(panelSpendStopKind(record)!, catalog)}</p>
                            ) : backupKeys !== null ? (
                              <p className="t2">{t(catalog, "misc.answerHonesty.liftPath", { liftPath: t(catalog, backupKeys.liftPath) })}</p>
                            ) : record.lift_path !== null && !liftPathIsOperatorOnly(record) ? (
                              <p className="t2">{t(catalog, "misc.answerHonesty.liftPath", { liftPath: record.lift_path })}</p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              </Fold>
            </section>

            {answer.abstention !== null ? (
              <section aria-label={t(catalog, "misc.answerHonesty.abstention")}>
                <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.abstention")}</span>}>
                  <div className="stack g4">
                    <p className="sm t2 cl-parts">
                      <span>{abstentionKindLabel(answer.abstention.kind, debateChromeCatalog)}</span>
                      <span>
                        {t(catalog, "misc.answerHonesty.cell", {
                          questionClass: answer.abstention.question_class,
                          riskTier: answer.abstention.risk_tier
                        })}
                      </span>
                      <span>{t(catalog, "misc.answerHonesty.price", { price: answer.abstention.price })}</span>
                    </p>
                    <p className="sm t2">{t(catalog, "misc.answerHonesty.unlock", { condition: answer.abstention.unlock_condition })}</p>
                    {parts(t(catalog, "misc.answerHonesty.registerLine", {
                      rowKey: answer.abstention.register_row_key,
                      version: answer.abstention.register_version,
                      unknownRef: answer.abstention.ledger_unknown_ref
                    }))}
                  </div>
                </Fold>
              </section>
            ) : null}

            <section aria-label={t(catalog, "misc.answerHonesty.perItemFreshness")}>
              <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.perItemFreshness")}</span>}>
                {freshness.kind === "EMPTY" ? (
                  <p className="sm t2">{t(catalog, "misc.answerHonesty.noGraphFreshness")}</p>
                ) : freshness.kind === "UNIFORM" ? (
                  <p className="sm t2">
                    {tPlural(catalog, "misc.answerHonesty.allGraphItems", freshness.items.length, locale, {
                      state: freshness.state
                    })}
                  </p>
                ) : (
                  <ul className="rows sm cl-recs">
                    {freshness.items.map((item) => (
                      <li key={item.subjectRef} data-honesty-item>
                        <p className="cl-parts t2"><span>{item.subjectRef}</span><span>{item.state}</span></p>
                      </li>
                    ))}
                  </ul>
                )}
              </Fold>
            </section>

            <section aria-label={t(catalog, "misc.answerHonesty.graphEdges")}>
              <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.graphEdges")}</span>}>
                {answer.edges.length === 0 ? (
                  <p className="sm t2">{t(catalog, "misc.answerHonesty.noEdges")}</p>
                ) : (
                  <ul className="rows sm cl-recs">
                    {answer.edges.map((edge) => (
                      <li key={edge.edge_id} data-honesty-item>
                        <p className="cl-parts t2">
                          <span className="b">{edge.relation}</span>
                          <span>{edge.from_node_ref}</span>
                          <span>{edge.target_ref}</span>
                          <span>{edge.target_kind}</span>
                          {edge.placeholder ? <span>{t(catalog, "misc.answerHonesty.placeholder")}</span> : null}
                          {leftoverEdgeIds.has(edge.edge_id) ? <span>{t(catalog, "misc.answerHonesty.notDrawnInTree")}</span> : null}
                        </p>
                        {edge.strength.status === "PRESENT"
                          ? parts(labeledNumberLine(catalog, edge.strength.number), "t2")
                          : parts(t(catalog, "misc.answerHonesty.strengthUnknown", { reason: edge.strength.reason }), "t2")}
                      </li>
                    ))}
                  </ul>
                )}
              </Fold>
            </section>

            <section aria-label={t(catalog, "misc.answerHonesty.numbersAndReplay")}>
              <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.numbersAndReplay")}</span>}>
                <div className="stack g8">
                  {answer.number_slots.length === 0 ? (
                    <p className="sm t2">{t(catalog, "misc.answerHonesty.noServedNumberSlots")}</p>
                  ) : (
                    <ul className="rows sm cl-recs">
                      {answer.number_slots.map((slot, index) => (
                        <li key={index} data-honesty-item>
                          {slot.status === "PRESENT"
                            ? parts(labeledNumberLine(catalog, slot.number), "t2")
                            : <p className="t2">{conditionMarkLabel(slot.mark, debateChromeCatalog)}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {/* The limits' own counts: the section above says them in words. */}
                  <p className="sm t2 cl-parts">
                    <span>{tPlural(catalog, "misc.answerHonesty.modelAttemptsConsumed", answer.cost_envelope.consumed_model_attempts, locale)}</span>
                    <span>{t(catalog, "misc.answerHonesty.budgetTier", { tier: answer.composition_budget_tier })}</span>
                  </p>
                  <p className="sm t2">{t(catalog, "misc.answerHonesty.protectedCore", { core: answer.cost_envelope.protected_core })}</p>
                  <p className="sm t2">{t(catalog, "misc.answerHonesty.basis", { basis: JSON.stringify(pageBasis(answer.cost_envelope.basis)) })}</p>
                </div>
              </Fold>
            </section>

            {answer.badges.length > 0 ? (
              <section aria-label={t(catalog, "misc.answerHonesty.badges")}>
                <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.badges")}</span>}>
                  <div className="cl-chips">
                    {answer.badges.map((badge) => (
                      <span key={badge} className="tag">{badge}</span>
                    ))}
                  </div>
                </Fold>
              </section>
            ) : null}

            <section aria-label={t(catalog, "misc.answerHonesty.whatWouldReverseThis")}>
              <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.whatWouldReverseThis")}</span>}>
                <p className="sm t2" {...textLang} data-ai-generated="true">{answer.reversal_point}</p>
              </Fold>
            </section>

            {answer.value_hinges.length > 0 ? (
              <section aria-label={t(catalog, "misc.answerHonesty.valueHinges")}>
                <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.valueHinges")}</span>}>
                  <ul className="rows sm cl-recs">
                    {answer.value_hinges.map((hinge) => (
                      <li key={hinge.value_hinge_ref} data-honesty-item>
                        <p className="cl-parts t2">
                          <span className="b">{hinge.left_option_ref}</span>
                          <span className="b">{hinge.right_option_ref}</span>
                          <span>
                            {hinge.weight_owner !== null
                              ? t(catalog, "misc.answerHonesty.weightsBy", {
                                  source: hinge.weight_source,
                                  owner: hinge.weight_owner
                                })
                              : t(catalog, "misc.answerHonesty.weights", { source: hinge.weight_source })}
                          </span>
                        </p>
                        <p className="t2">
                          {t(catalog, "misc.answerHonesty.rejectedCriteria", {
                            criteria: hinge.rejected_criteria.length === 0
                              ? t(catalog, "misc.answerHonesty.noneRecorded")
                              : hinge.rejected_criteria.join(", ")
                          })}
                        </p>
                      </li>
                    ))}
                  </ul>
                </Fold>
              </section>
            ) : null}

            {answer.shadow_suppressions.length > 0 ? (
              <section aria-label={t(catalog, "misc.answerHonesty.shadowSuppressions")}>
                <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.shadowSuppressions")}</span>}>
                  <ul className="rows sm cl-recs">
                    {answer.shadow_suppressions.map((suppression, index) => (
                      <li key={index} data-honesty-item>
                        <p className="cl-parts t2"><span className="b">{suppression.gate}</span><span>{suppression.subject_ref}</span></p>
                        <p className="t2">{t(catalog, "misc.answerHonesty.unlock", { condition: suppression.unlock_condition })}</p>
                      </li>
                    ))}
                  </ul>
                </Fold>
              </section>
            ) : null}

            <section aria-label={t(catalog, "misc.answerHonesty.buildsOnPreviousAnswer")}>
              <Fold defaultOpen head={<span className="sm">{t(catalog, "misc.answerHonesty.buildsOnPreviousAnswer")}</span>}>
                {answer.memory_disclosure !== null && answer.memory_disclosure.matched ? (
                  <div className="stack g8">
                    <p className="sm t2 cl-parts">
                      <span>{answer.memory_disclosure.tier ?? t(catalog, "misc.answerHonesty.tierUnrecorded")}</span>
                      <span>{answer.memory_disclosure.relation ?? t(catalog, "misc.answerHonesty.relationUnrecorded")}</span>
                    </p>
                    <p className="sm t2">
                      {t(catalog, "misc.answerHonesty.priorFreshness", {
                        freshness: answer.memory_disclosure.prior?.staleness_state
                          ?? t(catalog, "misc.answerHonesty.noLinkedPriorAnswer")
                      })}
                    </p>
                    {answer.memory_disclosure.unlink.available ? (
                      <button type="button" className="btn out sm" onClick={onUnlinkMemory}>
                        {t(catalog, "misc.answerHonesty.unlinkPriorAnswer")}
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <p className="sm t2">{t(catalog, "misc.answerHonesty.noMatchedPriorAnswer")}</p>
                )}
              </Fold>
            </section>

            <section aria-label={t(catalog, "misc.answerHonesty.executionLedgerDigest")}>
              <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.executionLedgerDigest")}</span>}>
                <div className="stack g8">
                  <p className="sm mut">{t(catalog, "misc.answerHonesty.handle", { handle: answer.ledger_digest_handle })}</p>
                  {ledgerError !== null ? (
                    <p className="sm t2" role="alert">
                      {ledgerError}
                    </p>
                  ) : ledgerDigest === null ? (
                    <p className="sm t2">{t(catalog, "misc.answerHonesty.ledgerDigestLoading")}</p>
                  ) : (
                    <>
                      <p className="sm t2">
                        {tPlural(
                          catalog,
                          "misc.answerHonesty.executedLedgerEntries",
                          ledgerDigest.entries.length,
                          locale
                        )}
                      </p>
                      <ul className="rows sm cl-recs">
                        {ledgerDigest.work_items.map((item) => (
                          <li key={item.node_ref} data-honesty-item>
                            <p className="cl-parts t2"><span className="b">{item.node_ref}</span><span>{item.status}</span></p>
                            {item.reason !== null ? <p className="t2">{item.reason}</p> : null}
                          </li>
                        ))}
                        {ledgerDigest.entries.map((entry) => (
                          <li key={entry.entry_ref} data-honesty-item>
                            <p className="cl-parts t2">
                              <span className="b">{entry.action_kind}</span>
                              <span>{entry.subject_ref}</span>
                              <span>{entry.outcome}</span>
                              <span>{entry.actor_ref}</span>
                            </p>
                            <p className="cl-parts mut"><span>{entry.started_at}</span><span>{entry.finished_at}</span></p>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </Fold>
            </section>

            {live.cycleRefusals.length > 0 ? (
              <section aria-label={t(catalog, "misc.answerHonesty.cycleRefusals")}>
                <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.cycleRefusals")}</span>}>
                  <div className="stack g8">
                    {live.cycleRefusals.map((code, index) => (
                      <p key={`${code}:${index}`} className="err">
                        <I.warn /><span>{t(catalog, "misc.answerHonesty.redirectedToSharedCrux", { code })}</span>
                      </p>
                    ))}
                  </div>
                </Fold>
              </section>
            ) : null}

            {live.honestyEvents.length > 0 || live.ledgerEvents.length > 0 ? (
              <section aria-label={t(catalog, "misc.answerHonesty.liveHonestyEvents")}>
                <Fold head={<span className="sm">{t(catalog, "misc.answerHonesty.liveHonestyEvents")}</span>}>
                  {parts(t(catalog, "misc.answerHonesty.eventsObserved", {
                    honestyCount: live.honestyEvents.length,
                    ledgerCount: live.ledgerEvents.length
                  }))}
                </Fold>
              </section>
            ) : null}
          </div>

          <section className="stack g8" aria-label={t(catalog, "misc.answerHonesty.authorizedInspection")}>
            <h3 className="b">{t(catalog, "misc.answerHonesty.authorizedInspection")}</h3>
            <button type="button" className="btn out sm" onClick={onShowInspection}>
              {t(catalog, "misc.answerHonesty.showMeWhy")}
            </button>
            {inspectionError !== null ? (
              <p className="sm t2" role="alert">
                {inspectionError}
              </p>
            ) : null}
            {inspection !== null ? (
              <pre className="cl-pre">
                {JSON.stringify(inspection, null, 2)}
              </pre>
            ) : null}
          </section>

          {live.investigationGaps.length > 0 ? (
            <section className="stack g12" aria-label={t(catalog, "misc.answerHonesty.investigateDeeper")}>
              <h3 className="b">{t(catalog, "misc.answerHonesty.investigateDeeper")}</h3>
              {live.investigationGaps.map((gap) => (
                <article key={gap.gap_ref} className="stack g12 cl-gap">
                  <div className="stack g4">
                    <p className="b">{gap.gap}</p>
                    <Parts className="sm mut" text={t(catalog, "misc.answerHonesty.modelAuthored", { verdict: conditionMarkLabel(gap.verdict, debateChromeCatalog) })} />
                    <Parts className="sm t2" text={t(catalog, "misc.answerHonesty.investigationEffort", {
                      reason: gap.why,
                      effort: gap.effort_grade
                    })} />
                  </div>
                  <pre className="cl-pre">{gap.constructed_prompt}</pre>
                  {gap.accepts_user_input ? (
                    <div className="field">
                      <label className="label" htmlFor={`cl-deeper-${gap.gap_ref}`}>{t(catalog, "misc.answerHonesty.optionalVerbatimInput")}</label>
                      <textarea
                        id={`cl-deeper-${gap.gap_ref}`}
                        className="textarea"
                        rows={3}
                        value={investigationInput[gap.gap_ref] ?? ""}
                        onChange={(event) => onInvestigationInput(gap.gap_ref, event.target.value)}
                      />
                    </div>
                  ) : null}
                  <button type="button" className="btn out sm" disabled={!token} onClick={() => onRecordInvestigation(gap)}>
                    {t(catalog, "misc.answerHonesty.recordInvestigateDeeperRequest")}
                  </button>
                  {!token ? (
                    <p className="sm mut">{t(catalog, "misc.answerHonesty.unlockActionsToRecord")}</p>
                  ) : null}
                </article>
              ))}
            </section>
          ) : null}

          <section className="stack g8" aria-label={t(catalog, "misc.answerHonesty.export")}>
            <h3 className="b">{t(catalog, "misc.answerHonesty.export")}</h3>
            {answerExport.available ? (
              <a className="btn sm" href={answerExport.href} download={answerExport.filename}>
                <I.download />{answerExport.label}
              </a>
            ) : (
              <p className="sm t2">{answerExport.message}</p>
            )}
          </section>

          {actionState !== null ? (
            <div ref={actionStatus} tabIndex={-1} role="status" data-honesty-status>
              <State>{actionState}</State>
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}
