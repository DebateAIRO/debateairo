import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { decrypt, encrypt, generateDek } from "../../packages/crypto/src/index.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;

function envelopeFor(userId: string, column: string, plaintext: string) {
  const key = generateDek();
  const aad = [
    "identity", "user", userId, "run:none", userId,
    "identity-confidentiality:test", "1"
  ] as const;
  return { key, aad, envelope: encrypt(key, Buffer.from(plaintext, "utf8"), aad), column };
}

async function insertUser(label: string) {
  const userId = randomUUID();
  const email = `${label}@example.test`;
  const encrypted = envelopeFor(userId, "email_ciphertext", email);
  await database.pool.query(`
    INSERT INTO identity."user" (
      user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
      phone_ciphertext,password_hash,pseudonym,state,adult_affirmed_at,created_at
    ) VALUES ($1,$2,$3::jsonb,$4::jsonb,NULL,$5,$6,'pending_verification',now(),now())
  `, [
    userId,
    createHmac("sha256", Buffer.alloc(32, 0x41)).update(email).digest(),
    JSON.stringify(encrypted.envelope),
    JSON.stringify(encrypted.envelope),
    "$argon2id$v=19$m=65536,t=3,p=1$fixture",
    `pseudonym-${label}`
  ]);
  return { userId, email, ...encrypted };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
}, 120_000);

afterAll(async () => database?.stop());

describe("S2 identity schema on real PostgreSQL", () => {
  it("creates the exact identity table inventory with the required contact, audit, and erasure column types", async () => {
    const tables = await database.pool.query<{ table_name: string }>(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema='identity' AND table_type='BASE TABLE'
      ORDER BY table_name
    `);
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      "account_erasure_notification_outbox", "account_erasure_request",
      "account_recovery_binding", "account_recovery_request",
      "account_recovery_state_event", "account_security_hold", "age_check",
      // 0235 reading the AIs' work: an opening while it is made (ids, a code, a time); it leaves with the account, or when an hour old.
      "ai_work_opening",
      // 0144 the small AI at step 2: one row naming the person, the cost and the time of each call.
      "ask_clarify_charge",
      // 0171 (the security review, F5): a call's charge reserved for its person before the call is paid, until the charge takes it or, an hour old, a
      // later reservation or the API's hourly sweep.
      "ask_clarify_reservation",
      // 0277: which question each small call before Start was made for.
      "ask_clarify_try",
      "audit_event", "authentication_risk_signal",
      // 0105 backup-email verification, 0106 known-password MFA recovery, 0104 password-only reset.
      "backup_email_control", "backup_email_notice", "backup_email_notice_binding", "backup_email_proof_window", "backup_email_source_window",
      // 0292: the calls before Start whose ended months stay as they were.
      "before_start_frozen",
      // 0277: the debate a call before Start was given to, each time it was.
      "before_start_link",
      "channel_binding",
      "consumer_passkey_challenge", "consumer_passkey_credential", "consumer_passkey_subject",
      "consumer_recovery_enrollment", "consumer_recovery_gate", "consumer_recovery_reservation", "consumer_recovery_token",
      "consumer_security_challenge", "consumer_security_notice", "consumer_totp_enrollment",
      "data_export",
      // 0131 V4 account memory: the reading level, debate visits and dig links.
      "debate_last_visit",
      // 0196 a dig's last step getting another try: each later attempt, and when a climb's attempt ended.
      "dig_attempt", "dig_attempt_end",
      "dig_link",
      // 0135 a dig's picks: the set and each pick.
      "dig_pick", "dig_pick_set",
      // 0171 (the security review, F2): a dig's own row, written with its run, so it is known as a dig whatever becomes of its parent.
      "dig_run",
      // 0153: the runner's mark that a dig has ended.
      "dig_tree_settled",
      "email_change_request", "email_change_send_window",
      // 0200 sign in with an emailed code: the permission to switch codes back on, the switch, each code (a keyed hash) and its mails.
      "email_code_grant", "email_code_setting",
      // 0201: each emailed code that confirms an everyday action (a keyed hash), with its mail.
      "email_confirm_code",
      "email_sign_in_code", "email_sign_in_mail",
      // 0258 the door to a failed task's content: one row per opening while it is being made; it leaves with the account.
      "failed_task_opening",
      // 0257: the person's "email me when it has finished" tick on a debate or dig that keeps failing; it leaves with the account.
      "finished_mail_wish",
      // 0137 public debates: a free ask, a public dig's contribution, the debate's updates, the report's writer and charges.
      "free_public_ask",
      // 0235 "Help us improve": one row per account that turned it off once; no row is on. It leaves with the account.
      "improve_setting",
      // 0133 investigations: a debate and its digs, their closings and the one reserve.
      "investigation", "investigation_closing",
      // 0134 the dig model: each dig's level.
      "investigation_dig_level",
      "investigation_member",
      // 0136 the investigation's final report: one per closing.
      "investigation_report",
      "investigation_reserve_event",
      // 0242 late, not lost: one row per story or report whose writers all failed on our side; it leaves with the account.
      "late_work",
      "login_challenge",
      // 0138 tree updates: the main answer's new versions.
      "main_answer_update", "mfa_factor",
      "mfa_recovery_control", "mfa_recovery_legacy_cohort", "mfa_recovery_notice", "mfa_recovery_notice_binding",
      "mfa_recovery_source_window", "mfa_recovery_staged_code",
      // 0156 the moderation notice: its queue and when it started. 0157 the statements of reasons: a hidden debate's final
      // ground, each step's grounds, the statement, what the queue has read and when it started. 0172 (M5): the sources the queue set aside.
      "moderation_decision", "moderation_ground", "moderation_notice", "moderation_notice_since",
      "moderation_statement", "moderation_statement_seen", "moderation_statement_since", "moderation_statement_stuck",
      // 0170 the daily outbound mail limit.
      "outbound_mail_daily_count", "outbound_mail_suppression",
      "page_reading_level",
      // 0201 a new passkey waits: each passkey born new, the grants and enrollments that make one so, the permission to trust one early.
      "passkey_trust_grant", "passkey_wait", "passkey_wait_grant",
      "password_recovery_control", "password_recovery_feed", "password_recovery_notice",
      "password_recovery_retry_lock", "password_recovery_source_window", "password_recovery_staged_code",
      "password_reset_control", "password_reset_notice", "password_reset_notice_binding", "password_reset_retry_lock", "password_reset_source_window",
      // 0134 the dig model: a path's rewrites and the turns that order them.
      "path_rewrite",
      // 0135 the path rewrite's material: the dig's own paths, stored before its turn.
      "path_rewrite_input",
      "path_rewrite_turn",
      // 0141 the path suggestions: what to dig into on one path, each time they are worked out.
      "path_suggestions",
      // 0138 tree updates: a path's rewrites that a dig did not start, and the turns that order them.
      "path_update", "path_update_turn",
      // 0158: one row per small AI call before Start, naming the person, the kind, the cost and the time.
      "pre_start_charge",
      // 0165: which try each of those calls was made for, and the debate it was given to at Start.
      "pre_start_try",
      "private_erasure_audit_binding",
      // 0171 (the security review, F4a): the forget scopes, one row while a definer's deletes run under an append-only guard.
      "private_forget_scope",
      // 0137 public debates: the public debates' contributions, updates and report charges. 0147 the public tree: the sealed copy, a dig's paths, the
      // AI check's pass, the climb's end, the answer's versions, a report and its copy, the skipped texts.
      "public_answer_update",
      // 0297: the cards a Start holds until its dig has joined.
      "public_card_hold",
      // 0152: what the AI checks on public rows used.
      "public_check_usage",
      "public_climb_done", "public_contribution", "public_contribution_check",
      // 0206: the runner's check's reason for a contribution it refused, a code; it goes with its contribution.
      "public_contribution_refusal",
      "public_debate_report",
      // 0281: the end games a public page shows and its advice flag, sealed under the publication's key beside its copies, once per piece.
      "public_debate_result",
      "public_debate_update",
      // 0194 upvotes on public debates: one row per account per public debate; the row leaves with the account.
      "public_debate_upvote",
      // 0297: the other cards of a dig made of several; they go with its contribution.
      "public_dig_also_card",
      "public_dig_input",
      // 0151: a report on a public debate and the queue's log; public_review_purged, below, is the receipt of what six months removed.
      // 0157: a person's close of a report, the mails to the reporter (and when they started), the words an automatic hide copied.
      "public_flag", "public_flag_answer", "public_flag_event", "public_flag_mail", "public_flag_mail_since", "public_flag_quote",
      "public_material", "public_page_skip",
      // 0303: the open point a Start holds until its dig has joined.
      "public_point_hold",
      "public_report", "public_report_charge",
      // 0149: a report's publication-check record and the public reference of each update on the page.
      "public_report_check",
      // 0259: a public report whose story was served not checked, a code; it goes with its report.
      "public_report_story_not_checked",
      "public_report_writer",
      // 0150: a public debate under review: its log, its corrections, the digs detached when it was hidden, what each reviewer read.
      "public_review_correction", "public_review_detached", "public_review_event", "public_review_purged", "public_review_read", "public_update_ref",
      "publication_event_binding",
      // 0296 the copies the publication check said no to: a digest and the reasons' codes, one row per copy; they leave with the account.
      "publish_refusal",
      // 0296 Make public as a request the site keeps: one row per debate, its latest request; it leaves with the account.
      "publish_request",
      // 0237 publishing waits for its checks: one row per debate, its latest wait; it leaves with the account.
      "publish_wait",
      "recovery_code", "recovery_email_request",
      // 0188 the Owner's permit for a locked-out account: the asks, and the sealed mails of each.
      "recovery_permit", "recovery_permit_notice", "recovery_permit_notice_binding",
      // 0254: a prompt our own check refused before it was sent, sealed under the debate's key; it goes with the debate's page texts and the debate.
      "refused_prompt",
      "registration_region",
      // 0208 remember this device: one row per remembered browser (the device token's keyed hash), and each session one made; they leave with the account.
      "remembered_device", "remembered_device_session",
      // 0198 the report by email: one row per account per report version, only when the person ticked the box; it leaves with the account.
      "report_mail_wish",
      // 0259: a private report whose story was served not checked, a code; it goes with its report.
      "report_story_not_checked",
      "restore_fence", "run_execution_binding",
      // 0143 the hand-over of a paused debate: which release and settings version it moved from and to.
      "run_handover",
      // 0134 the month pause of a running debate.
      "run_pause_event",
      // 0138 tree updates: a run's purpose lines.
      "run_purpose_lines",
      "runtime_audit_attempt",
      // 0162 saved questions: a person's questions not started yet, each part sealed under the question's own key.
      "saved_question",
      "sensitive_data_consent", "session",
      // 0200: which second step signed each session in.
      "session_sign_in_step",
      "social_enrollment", "social_flow", "social_identity", "staff_webauthn_metadata", "step_up_grant", "synthesis_check_erasure_binding",
      "totp_login_lockout", "unfinished_signup_key_cleanup", "user",
      "verification_delivery_reservation", "verification_token_credential",
      // 0293: which kept question a waiting debate was started from, until it starts or its person takes it back.
      "waiting_question",
      // 0132 web evidence store: a debate's searches, pages, transient page texts, readings, extracts, packs, picks, choices.
      "web_extract", "web_pack", "web_page", "web_page_text",
      // 0139 passage retention: each deletion of a debate's passages, with its codes and counts.
      "web_passage_wipe", "web_pick",
      // 0134 the web plan: the planner's decision for each path.
      "web_plan_path",
      "web_reading", "web_reply_text", "web_researched", "web_search",
      // 0139 passage retention: a debate's shown quotes (kept) and its saved replies (transient).
      "web_shown_quote"
    ]);

    const columns = await database.pool.query<{ table_name: string; column_name: string; data_type: string }>(`
      SELECT relation.relname AS table_name,attribute.attname AS column_name,
        pg_catalog.format_type(attribute.atttypid,attribute.atttypmod) AS data_type
      FROM pg_catalog.pg_attribute AS attribute
      JOIN pg_catalog.pg_class AS relation ON relation.oid=attribute.attrelid
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid=relation.relnamespace
      WHERE namespace.nspname='identity'
        AND attribute.attnum>0 AND NOT attribute.attisdropped
        AND (relation.relname,attribute.attname) IN (
          ('user','user_id'),('user','email_blind_index'),('user','email_ciphertext'),
          ('user','recovery_email_ciphertext'),('user','phone_ciphertext'),
          ('user','phone_source'),('user','phone_verification_status'),('user','phone_updated_at'),
          ('audit_event','prev_hash'),('audit_event','this_hash'),
          ('audit_event','actor_ciphertext'),('audit_event','occurred_at'),
          ('audit_event','source_context'),('audit_event','success'),
          ('account_erasure_notification_outbox','message_id'),
          ('account_erasure_notification_outbox','channel_binding_id'),
          ('account_erasure_notification_outbox','event_kind'),
          ('account_erasure_notification_outbox','claim_token'),
          ('account_erasure_request','erasure_id'),
          ('account_erasure_request','cancellation_ref'),
          ('account_erasure_request','execute_at'),
          ('account_erasure_request','prepared_run_ids'),
          ('private_erasure_audit_binding','request_ref'),
          ('private_erasure_audit_binding','forensic_source_context'),
          ('publication_event_binding','reservation_id'),
          ('publication_event_binding','action'),
          ('run_execution_binding','execution_ref'),
          ('run_execution_binding','run_id'),
          ('runtime_audit_attempt','attempt_id'),
          ('runtime_audit_attempt','backend_pid'),
          ('runtime_audit_attempt','transaction_id')
        )
      ORDER BY relation.relname,attribute.attname
    `);
    expect(columns.rows).toEqual([
      { table_name: "account_erasure_notification_outbox", column_name: "channel_binding_id", data_type: "uuid" },
      { table_name: "account_erasure_notification_outbox", column_name: "claim_token", data_type: "uuid" },
      { table_name: "account_erasure_notification_outbox", column_name: "event_kind", data_type: "text" },
      { table_name: "account_erasure_notification_outbox", column_name: "message_id", data_type: "uuid" },
      { table_name: "account_erasure_request", column_name: "cancellation_ref", data_type: "uuid" },
      { table_name: "account_erasure_request", column_name: "erasure_id", data_type: "uuid" },
      { table_name: "account_erasure_request", column_name: "execute_at", data_type: "timestamp with time zone" },
      { table_name: "account_erasure_request", column_name: "prepared_run_ids", data_type: "uuid[]" },
      { table_name: "audit_event", column_name: "actor_ciphertext", data_type: "jsonb" },
      { table_name: "audit_event", column_name: "occurred_at", data_type: "timestamp with time zone" },
      { table_name: "audit_event", column_name: "prev_hash", data_type: "bytea" },
      { table_name: "audit_event", column_name: "source_context", data_type: "jsonb" },
      { table_name: "audit_event", column_name: "success", data_type: "boolean" },
      { table_name: "audit_event", column_name: "this_hash", data_type: "bytea" },
      { table_name: "private_erasure_audit_binding", column_name: "forensic_source_context", data_type: "jsonb" },
      { table_name: "private_erasure_audit_binding", column_name: "request_ref", data_type: "uuid" },
      { table_name: "publication_event_binding", column_name: "action", data_type: "text" },
      { table_name: "publication_event_binding", column_name: "reservation_id", data_type: "uuid" },
      { table_name: "run_execution_binding", column_name: "execution_ref", data_type: "uuid" },
      { table_name: "run_execution_binding", column_name: "run_id", data_type: "uuid" },
      { table_name: "runtime_audit_attempt", column_name: "attempt_id", data_type: "uuid" },
      { table_name: "runtime_audit_attempt", column_name: "backend_pid", data_type: "integer" },
      { table_name: "runtime_audit_attempt", column_name: "transaction_id", data_type: "xid8" },
      { table_name: "user", column_name: "email_blind_index", data_type: "bytea" },
      { table_name: "user", column_name: "email_ciphertext", data_type: "jsonb" },
      { table_name: "user", column_name: "phone_ciphertext", data_type: "jsonb" },
      { table_name: "user", column_name: "phone_source", data_type: "text" },
      { table_name: "user", column_name: "phone_updated_at", data_type: "timestamp with time zone" },
      { table_name: "user", column_name: "phone_verification_status", data_type: "text" },
      { table_name: "user", column_name: "recovery_email_ciphertext", data_type: "jsonb" },
      { table_name: "user", column_name: "user_id", data_type: "uuid" }
    ]);
  });

  it("allows update and delete on all five mutable identity tables", async () => {
    const mutableUser = await insertUser("mutable-user");
    await expect(database.pool.query(
      `UPDATE identity."user" SET state='active' WHERE user_id=$1`, [mutableUser.userId]
    )).resolves.toMatchObject({ rowCount: 1 });
    await expect(database.pool.query(
      `DELETE FROM identity."user" WHERE user_id=$1`, [mutableUser.userId]
    )).resolves.toMatchObject({ rowCount: 1 });

    const mfaUser = await insertUser("mutable-mfa");
    const mfa = await database.pool.query<{ mfa_factor_id: string }>(`
      INSERT INTO identity.mfa_factor (
        user_id,factor_type,secret_ciphertext,credential_id,public_key,state,created_at
      ) VALUES ($1,'totp',$2::jsonb,NULL,NULL,'pending',now()) RETURNING mfa_factor_id
    `, [mfaUser.userId, JSON.stringify(mfaUser.envelope)]);
    await expect(database.pool.query(
      `UPDATE identity.mfa_factor SET state='active',verified_at=now() WHERE mfa_factor_id=$1`,
      [mfa.rows[0]!.mfa_factor_id]
    )).resolves.toMatchObject({ rowCount: 1 });
    await expect(database.pool.query(
      `DELETE FROM identity.mfa_factor WHERE mfa_factor_id=$1`, [mfa.rows[0]!.mfa_factor_id]
    )).resolves.toMatchObject({ rowCount: 1 });

    const recoveryUser = await insertUser("mutable-recovery");
    const recovery = await database.pool.query<{ recovery_code_id: string }>(`
      INSERT INTO identity.recovery_code (user_id,code_hash,created_at)
      VALUES ($1,'$argon2id$fixture',now()) RETURNING recovery_code_id
    `, [recoveryUser.userId]);
    await expect(database.pool.query(
      `UPDATE identity.recovery_code SET consumed_at=now() WHERE recovery_code_id=$1`,
      [recovery.rows[0]!.recovery_code_id]
    )).resolves.toMatchObject({ rowCount: 1 });
    await expect(database.pool.query(
      `DELETE FROM identity.recovery_code WHERE recovery_code_id=$1`, [recovery.rows[0]!.recovery_code_id]
    )).resolves.toMatchObject({ rowCount: 1 });

    const channelUser = await insertUser("mutable-channel");
    const channel = await database.pool.query<{ channel_binding_id: string }>(`
      INSERT INTO identity.channel_binding (
        user_id,channel_type,address_ciphertext,state,created_at
      ) VALUES ($1,'recovery_email',$2::jsonb,'pending_verification',now())
      RETURNING channel_binding_id
    `, [channelUser.userId, JSON.stringify(channelUser.envelope)]);
    await expect(database.pool.query(
      `UPDATE identity.channel_binding SET state='verified',verified_at=now()
       WHERE channel_binding_id=$1`, [channel.rows[0]!.channel_binding_id]
    )).resolves.toMatchObject({ rowCount: 1 });
    await expect(database.pool.query(
      `DELETE FROM identity.channel_binding WHERE channel_binding_id=$1`, [channel.rows[0]!.channel_binding_id]
    )).resolves.toMatchObject({ rowCount: 1 });

    const sessionUser = await insertUser("mutable-session");
    const session = await database.pool.query<{ session_id: string }>(`
      INSERT INTO identity.session (
        user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,
        idle_expires_at,absolute_expires_at,last_mfa_at
      ) VALUES ($1,$2,$3,'{}'::jsonb,now(),now(),
        now()+interval '14 days',now()+interval '90 days',now())
      RETURNING session_id
    `, [
      sessionUser.userId,
      `sha256:${randomBytes(32).toString("hex")}`,
      `sha256:${randomBytes(32).toString("hex")}`
    ]);
    await expect(database.pool.query(
      `UPDATE identity.session SET revoked_at=now() WHERE session_id=$1`, [session.rows[0]!.session_id]
    )).resolves.toMatchObject({ rowCount: 1 });
    await expect(database.pool.query(
      `DELETE FROM identity.session WHERE session_id=$1`, [session.rows[0]!.session_id]
    )).resolves.toMatchObject({ rowCount: 1 });
  });

  it("rejects update and delete of append-only audit events with SQLSTATE 55000", async () => {
    const auditId = randomUUID();
    const auditToken = randomUUID();
    await database.pool.query(`
      INSERT INTO identity.audit_event (
        audit_id,prev_hash,this_hash,actor_ciphertext,actor_key_ref,event_type,
        target_type,target_id,occurred_at,source_context,decision,success,justification
      ) VALUES ($1,NULL,$2,NULL,$3,'identity.login','identity.user',$3,
        now(),'{}'::jsonb,'ALLOW',true,NULL)
    `, [auditId, Buffer.alloc(32, 0x7a), auditToken]);

    await expect(database.pool.query(
      `UPDATE identity.audit_event SET success=false WHERE audit_id=$1`, [auditId]
    )).rejects.toMatchObject({ code: "55000" });
    await expect(database.pool.query(
      `DELETE FROM identity.audit_event WHERE audit_id=$1`, [auditId]
    )).rejects.toMatchObject({ code: "55000" });
  });

  it("stores no plaintext email while preserving AEAD round-trip capability", async () => {
    const inserted = await insertUser("confidential-email");
    const row = await database.pool.query<{ email_ciphertext: ReturnType<typeof encrypt> }>(`
      SELECT email_ciphertext FROM identity."user" WHERE user_id=$1
    `, [inserted.userId]);
    const plaintextContactColumns = await database.pool.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema='identity' AND table_name='user'
        AND column_name IN ('email','recovery_email','phone')
    `);

    expect(plaintextContactColumns.rows).toEqual([]);
    expect(JSON.stringify(row.rows[0]!.email_ciphertext)).not.toContain(inserted.email);
    expect(decrypt(inserted.key, row.rows[0]!.email_ciphertext, inserted.aad).toString("utf8"))
      .toBe(inserted.email);
  });
});
