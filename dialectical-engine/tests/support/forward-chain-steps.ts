/**
 * The forward chain's steps, in order: the one list the tests keep of them.
 *
 * A test that needs the whole chain, its last step, the steps after one of them or a step's place reads it here, so a
 * new step adds one line below instead of an edit in every test that used to spell the chain out. tests/architecture/migration-forward-chain.test.ts
 * checks this list against the chain itself (the plan's steps, the STEPS literal of
 * packages/db/src/migration-forward-chain.ts and each step's n1 header), so a new step turns that test red on purpose
 * until its line is added here.
 *
 * Each line is the step's file name and its n1 header (side-by-side spec §5, packages/db/src/migration-n1.ts). Steps up
 * to 0122 predate the header ("none"). From 0123 on a step is "expand" or "drained" and keeps the verifier in force,
 * except row-level security's 0130, which brings its own ("drained, own verifier"). A step whose whole body is one
 * concurrent index build also says `-- n1: outside-transaction`: "expand, outside transaction".
 */
export type ForwardStepN1 = "none" | "expand" | "expand, outside transaction" | "drained" | "drained, own verifier";

const STEPS: ReadonlyArray<readonly [name: string, n1: ForwardStepN1]> = [
  ["0111_billing_netopia.sql", "none"],
  ["0112_auth_db_batch.sql", "none"],
  ["0113_billing_price_currencies.sql", "none"],
  ["0114_role_rotation.sql", "none"],
  ["0115_data_export.sql", "none"],
  ["0116_mail_locale.sql", "none"],
  ["0117_debate_shape_map.sql", "none"],
  ["0118_language_check_spend.sql", "none"],
  ["0119_reclaim_resume.sql", "none"],
  ["0120_reply_measures.sql", "none"],
  ["0121_engine_verdict.sql", "none"],
  ["0122_engine_map_check.sql", "none"],
  ["0123_side_by_side_releases.sql", "drained"],
  ["0124_settings_activation.sql", "expand"],
  ["0125_italy_specific_approval.sql", "expand"],
  ["0126_synthesis_check.sql", "drained"],
  ["0127_publication_review.sql", "drained"],
  ["0128_threat_reports.sql", "drained"],
  ["0129_support_answer_scope.sql", "drained"],
  ["0130_row_level_security.sql", "drained, own verifier"],
  ["0131_v4_account_memory.sql", "expand"],
  ["0132_web_evidence.sql", "expand"],
  ["0133_investigations.sql", "expand"],
  ["0134_dig_model_and_month_pause.sql", "expand"],
  ["0135_dig_picks.sql", "expand"],
  ["0136_investigation_reports.sql", "expand"],
  ["0137_public_debates.sql", "expand"],
  ["0138_tree_updates.sql", "expand"],
  ["0139_passage_retention.sql", "expand"],
  ["0140_internal_spend_kinds.sql", "drained"],
  ["0141_path_suggestions.sql", "expand"],
  ["0142_team_limit.sql", "drained"],
  ["0143_run_handover.sql", "expand"],
  ["0144_ask_clarify_charge.sql", "drained"],
  ["0145_web_researched_unsettled.sql", "expand"],
  ["0146_team_allowances.sql", "drained"],
  ["0147_public_tree.sql", "expand"],
  ["0148_erasure_keeps_public.sql", "drained"],
  ["0149_public_report_team_month.sql", "drained"],
  ["0150_public_review.sql", "drained"],
  ["0151_public_flag.sql", "drained"],
  ["0152_report_export_and_check_usage.sql", "expand"],
  ["0153_dig_tree_settled.sql", "expand"],
  ["0154_region_iceland_liechtenstein.sql", "expand"],
  ["0155_owner_answer_writes.sql", "expand"],
  ["0156_moderation_notice.sql", "expand"],
  ["0157_moderation_statements.sql", "expand"],
  ["0158_pre_start_charge.sql", "drained"],
  ["0159_start_paths.sql", "expand"],
  ["0160_path_results.sql", "expand"],
  ["0161_path_progress.sql", "expand"],
  ["0162_saved_questions.sql", "expand"],
  ["0163_carry_on_session_free_digs.sql", "drained"],
  ["0164_main_answer_path_added.sql", "drained"],
  ["0165_pre_start_release.sql", "drained"],
  ["0166_main_answer_times.sql", "expand"],
  ["0167_public_report_own_carrier.sql", "expand"],
  ["0168_set_aside_continue.sql", "drained"],
  ["0169_piece_settings_version.sql", "expand"],
  ["0170_outbound_mail_limit.sql", "expand"],
  ["0171_security_review_hardening.sql", "drained"],
  ["0172_moderation_notice_fixes.sql", "drained"],
  ["0173_settle_dismissed_flag.sql", "drained"],
  ["0174_public_review_ungrounded_door.sql", "drained"],
  ["0175_statement_ai_read_verdict.sql", "drained"],
  ["0176_moderation_final_outcome.sql", "drained"],
  ["0177_erased_owner_unlinked.sql", "drained"],
  ["0178_security_fixes_run3.sql", "expand"],
  ["0179_password_reset_notice_due.sql", "expand, outside transaction"],
  ["0180_backup_email_notice_due.sql", "expand, outside transaction"],
  ["0181_mfa_recovery_notice_due.sql", "expand, outside transaction"],
  ["0182_mfa_recovery_control_user_started.sql", "expand, outside transaction"],
  ["0183_unfinished_signup_expiry.sql", "expand"],
  ["0184_staff_rekey_permit.sql", "expand"],
  ["0185_release_history.sql", "expand"],
  ["0186_preview_buyers.sql", "expand"],
  ["0187_passkey_allow_credentials.sql", "expand"],
  ["0188_recovery_permit.sql", "expand"],
  ["0189_free_debate_refused_by_check.sql", "expand"],
  ["0190_check_deletes_public_debate.sql", "expand"],
  ["0191_preview_buyer_add_key_only.sql", "drained"],
  ["0192_registration_country_read.sql", "expand"],
  ["0193_google_return_connects_account.sql", "expand"],
  ["0194_public_debate_upvotes.sql", "expand"],
  ["0195_public_report_states.sql", "expand"],
  ["0196_dig_step_attempts.sql", "drained"],
  ["0197_private_dig_rewrite_attempts.sql", "drained"],
  ["0198_report_mail_wish.sql", "expand"],
  ["0199_passkey_after_sign_in.sql", "expand"],
  ["0200_emailed_sign_in_code.sql", "expand"],
  ["0201_new_passkey_wait.sql", "expand"],
  ["0202_public_card_dig.sql", "expand"],
  ["0203_session_survives_browser_line_change.sql", "expand"],
  ["0204_own_list_totals.sql", "expand"],
  ["0205_publication_check_personal_data.sql", "expand"],
  ["0206_refusal_reasons_and_report_reservation.sql", "expand"],
  ["0207_ai_cost.sql", "expand"],
  ["0208_remembered_device.sql", "expand"],
  ["0209_gate_reopen.sql", "expand"],
  ["0210_ledger_entry_run.sql", "expand, outside transaction"],
  ["0211_run_progress_event_run.sql", "expand, outside transaction"],
  ["0212_work_item_run.sql", "expand, outside transaction"],
  ["0213_work_item_settled_artifact.sql", "expand, outside transaction"],
  ["0214_answer_run.sql", "expand, outside transaction"],
  ["0215_answer_work_item.sql", "expand, outside transaction"],
  ["0216_abstention_answer.sql", "expand, outside transaction"],
  ["0217_condition_mark_answer.sql", "expand, outside transaction"],
  ["0218_served_number_answer.sql", "expand, outside transaction"],
  ["0219_served_number_event_number.sql", "expand, outside transaction"],
  ["0220_reduced_judgement_node.sql", "expand, outside transaction"],
  ["0221_stranger_restatement_subject.sql", "expand, outside transaction"],
  ["0222_node_review_run.sql", "expand, outside transaction"],
  ["0223_propagation_run_run.sql", "expand, outside transaction"],
  ["0224_value_hinge_run.sql", "expand, outside transaction"],
  ["0225_reversal_point_hinge.sql", "expand, outside transaction"],
  ["0226_run_row_activation_event_run.sql", "expand, outside transaction"],
  ["0227_memory_link_source_run.sql", "expand, outside transaction"],
  ["0228_memory_link_event_link.sql", "expand, outside transaction"],
  ["0229_candidate_record_source_run.sql", "expand, outside transaction"],
  ["0230_pull_record_link.sql", "expand, outside transaction"],
  ["0231_session_check_without_a_write.sql", "expand"],
  ["0232_public_listing.sql", "expand"],
  ["0233_refusal_record.sql", "expand"],
  ["0234_ai_problems.sql", "expand"],
  ["0235_ai_work_reading.sql", "expand"],
  ["0236_debate_ai_calls.sql", "expand"],
  ["0237_publish_waits.sql", "expand"],
  ["0238_cache_write_tokens.sql", "expand"],
  ["0240_backups_in_ai_reads.sql", "expand"],
  ["0241_export_improve_setting_and_publish_waits.sql", "expand"],
  ["0242_late_work.sql", "expand"],
  ["0243_run_expected_figure.sql", "expand"],
  ["0245_team_tools_unlock.sql", "expand"],
  ["0246_call_prompt_run_recorded.sql", "expand, outside transaction"],
  ["0247_delete_takes_the_digs.sql", "expand"],
  ["0248_dig_deleted_alone_rule.sql", "expand"],
  ["0249_public_listing_languages.sql", "expand"],
  ["0250_one_check_with_a_proposed_version.sql", "drained"],
  ["0251_support_status_read.sql", "drained"],
  ["0252_help_chat_conversations.sql", "expand"],
  ["0253_failed_debate_keeps_its_texts.sql", "expand"],
  ["0254_failure_says_what_and_where.sql", "expand"],
  ["0255_nothing_typed_at_start.sql", "drained"],
  ["0256_private_copy.sql", "expand"],
  ["0257_failed_tasks_list_and_reopen.sql", "drained"],
  ["0258_failed_task_door_and_team_alarms.sql", "expand"],
  ["0259_report_story_served_not_checked.sql", "expand"],
  ["0260_rewrite_and_answer_served_not_checked.sql", "drained"],
  ["0261_failed_run_end.sql", "drained"],
  ["0262_private_copy_way_out.sql", "expand"],
  ["0263_public_join_refuses_a_private_dig.sql", "drained"],
  ["0264_private_copy_list.sql", "expand"],
  ["0265_private_copy_closed_pages.sql", "drained"],
  ["0266_private_copy_review_revision.sql", "drained"],
  ["0267_setup_fault_mail_and_site_paid.sql", "expand"],
  ["0268_skipped_turn_rows.sql", "expand"],
  ["0269_private_copy_after_a_review.sql", "drained"],
  ["0270_run_ready_minutes.sql", "expand"],
  ["0271_private_copy_loose_ends.sql", "drained"],
  ["0272_private_copy_dig_check.sql", "expand"],
  ["0273_gate_reopen_openai.sql", "drained"],
  ["0274_run_ready_by.sql", "expand"],
  ["0275_same_company_review.sql", "expand"],
  ["0276_live_marks.sql", "expand"],
  ["0277_before_start_link.sql", "expand"],
  ["0278_private_erasure_audit_binding_run.sql", "expand, outside transaction"],
  ["0279_waiting_run_handover.sql", "expand"],
  ["0280_path_result.sql", "expand"],
  ["0281_public_debate_result.sql", "expand"],
  ["0282_right_now_counts.sql", "expand"],
  ["0292_set_aside_finish.sql", "expand"],
  ["0293_waiting_run_cancel.sql", "expand"],
  ["0294_waiting_for_ais.sql", "expand"],
  ["0295_debate_deletion_request.sql", "expand"],
  ["0296_publish_requests.sql", "expand"],
  ["0297_linked_public_cards.sql", "expand"],
  ["0298_waiting_alarms.sql", "expand"],
  ["0300_waiting_mail.sql", "expand"],
  ["0301_cleaned_versions.sql", "expand"],
  ["0302_public_open_point_dig.sql", "expand"],
  ["0303_public_open_point_hold.sql", "expand"]
];

/** Every step's file name, in chain order. */
export const FORWARD_STEPS: readonly string[] = Object.freeze(STEPS.map(([name]) => name));
/** The chain's last step: the head this code migrates a database to. */
export const LAST_STEP: string = FORWARD_STEPS.at(-1)!;

/** The step whose file name starts with `step` ("0132" or "0132_web_evidence.sql"); a name the list lacks throws. */
export function forwardStep(step: string): string {
  const found = FORWARD_STEPS.filter((name) => name.startsWith(step));
  if (found.length !== 1) throw new Error(`FORWARD_STEPS has no single step ${step} (tests/support/forward-chain-steps.ts)`);
  return found[0]!;
}
/** The step's place in the chain, counted from 0 (0111 is 0). */
export const stepIndex = (step: string): number => FORWARD_STEPS.indexOf(forwardStep(step));
/** The step and every step after it, in order. */
export const stepsFrom = (step: string): readonly string[] => FORWARD_STEPS.slice(stepIndex(step));
/** Every step after it, in order. */
export const stepsAfter = (step: string): readonly string[] => FORWARD_STEPS.slice(stepIndex(step) + 1);
/** Every step before it, in order. */
export const stepsBefore = (step: string): readonly string[] => FORWARD_STEPS.slice(0, stepIndex(step));

/** The entry of `chain` (a plan's forward chain, receipts, names) that sits at the step's place in this list. */
export function atStep<T>(chain: readonly T[], step: string): T {
  const entry = chain[stepIndex(step)];
  if (entry === undefined) throw new Error(`the chain has no entry at ${forwardStep(step)}'s place`);
  return entry;
}

/** What the step's n1 header declares, as the plan parses it (packages/db/src/migration-n1.ts): no header is all false. */
export function n1Of(step: string): Readonly<{ expand: boolean; drained: boolean; keepsVerifier: boolean }> {
  const n1 = STEPS[stepIndex(step)]![1];
  if (n1 === "none") return Object.freeze({ expand: false, drained: false, keepsVerifier: false });
  const expand = n1 === "expand" || n1 === "expand, outside transaction";
  return Object.freeze({ expand, drained: !expand, keepsVerifier: n1 !== "drained, own verifier" });
}

/** Whether the step's n1 header also says `-- n1: outside-transaction` (its whole body is one concurrent index build). */
export const outsideTransactionOf = (step: string): boolean => STEPS[stepIndex(step)]![1] === "expand, outside transaction";

/** The step's loader in packages/db/src/migration-forward-chain.ts: loadForward0132; the first steps kept older names. */
export function loaderOf(step: string): string {
  const name = forwardStep(step);
  const older: Readonly<Record<string, string>> = {
    "0111_billing_netopia.sql": "loadForward111", "0112_auth_db_batch.sql": "loadForwardAuthDbBatch", "0115_data_export.sql": "loadForward115"
  };
  return older[name] ?? `loadForward${name.slice(0, 4)}`;
}
/** How STEPS in packages/db/src/migration-forward-chain.ts reads from this step to its end: "loadForward0132,loadForward0133,…]);", the last step's loader last. */
export const stepsLiteralFrom = (step: string): string => `${stepsFrom(step).map(loaderOf).join(",")}]);`;

/** A probe step's name, `offset` numbers after `after` (this chain's last step unless given): stepNameAfter(1, "probe") is the last step's number plus one, then "_probe.sql". */
export function stepNameAfter(offset: number, label: string, after: string = LAST_STEP): string {
  return `${String(Number(after.slice(0, 4)) + offset).padStart(4, "0")}_${label}.sql`;
}
