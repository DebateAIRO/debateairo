import type { ExportSnapshot, DebateEntry, RoleRotation, Row, SupportCaseEntry, SupportSessionEntry, SynthesisCheckEntry, PublicationReviewEntry, WebSourceEntry } from "./types.js";
import type { RecordAad } from "../../../../packages/crypto/src/records.js";
import { TypedDomainError } from "@debateai/kernel";
import { PUBLIC_REPORT_CARRIER_MARK } from "@debateai/db";
import { SavedQuestionDocSchema, savedQuestionFromStore, savedQuestionOwnWords } from "@debateai/contract";
import { DataExportBuildError, project, row, rows, string, type RawRow } from "./raw-rows.js";
import { arrangeDigs, DIG_KEEP_COLUMNS, DIG_RAW_SECTIONS, type DigExportCarrier } from "./digs.js";

export type ExportClaim = Readonly<{
  exportId: string; userId: string; ownerRef: string; sessionId: string;
  locale: string; requestedAt: Date; attempt: number;
}>;

export const RAW_SECTIONS = [
  "user", "channels", "registration_region", "age_checks", "erasure_requests",
  "mfa_factors", "passkey_credentials", "recovery_codes", "sessions", "social_identities",
  "email_change_requests", "recovery_email_requests", "recovery_requests", "runs",
  "erasure_tombstones", "visibility_events", "legal_acceptances", "sensitive_data_consents",
  "billing", "support_sessions", "support_messages", "support_cases", "support_case_events",
  "support_case_messages", "support_ratings", "support_key_states",
  // The help chat's saved conversations of the account (0252, identity.read_data_export_help_chats), each sealed under its own key.
  "help_chats",
  "audit_events", "threat_reports",
  // V4 account memory (migration 0131, identity.read_data_export_page_memory).
  "page_reading_level", "debate_visits", "dig_links",
  // The Perplexity plan's stores: each debate's web evidence (0132, identity.read_data_export_web_evidence) and the
  // investigations with the reserve events (0133, identity.read_data_export_investigations).
  "web_evidence", "investigations", "reserve_events",
  // A dig's records, each reader's whole answer (./digs.ts): its level, path rewrites, pauses and web plans (0134), its picks and
  // the material its rewrite was given (0135), its contribution to a public debate and the Free plan's own publications (0137),
  // what a public dig handed the page (0147), and the path and main-answer updates digs caused (0138, 0150).
  ...DIG_RAW_SECTIONS,
  // When step 2's small AI read the person's question (0144, identity.read_data_export_ask_clarify): the time only (README C5).
  "ask_clarify_calls",
  // When the small AIs before Start ran for the person (0158, identity.read_data_export_pre_start): the time and the kind only.
  "pre_start_calls",
  // The reports the person made with the Report button (0152, identity.read_data_export_public_flags). Not what the AI answered.
  "public_flags",
  // 0157 (D1, D4): the person's statements of reasons, 0156's earlier notices and the answers to their reports (identity.read_data_export_moderation).
  "moderation",
  // V4 start step, Task 39e: the questions not started yet (0162, identity.read_data_export_saved_questions), each opened with its own key.
  "saved_questions",
  // The public debates the person upvoted (0194, identity.read_data_export_public_debate_upvotes): the debate and the time only.
  "public_debate_upvotes",
  // The later attempts of the person's own digs' last step (0196, identity.read_data_export_dig_attempts): no staff member, release or model.
  "dig_attempts",
  // The person's wishes to get a report by email (0198, identity.read_data_export_report_mail_wishes): the debate, the version, when and how it ended.
  "report_mail_wishes",
  // Sign in with an emailed code (0200, identity.read_data_export_email_sign_in): the switch, and what signed each session in.
  // Never a code, its hash or its sealed mail: those live minutes and are erased, not kept.
  "email_code_setting", "sign_in_steps",
  // A new passkey waits (0201, identity.read_data_export_new_passkeys): each passkey born new, the session that added it, from
  // when it was trusted and whether someone said "It was me". Never a confirmation code or a permission.
  "new_passkeys",
  // Remember this device (0208, identity.read_data_export_remembered_devices): each browser remembered, the second step it
  // was remembered with, when, its end, its last use and the sessions it made. Never the device token or its hash.
  "remembered_devices",
  // "Help us improve" (0241, identity.read_data_export_improve_setting): a list of one row, the person's choice and when they
  // last changed it, read through 0235's own state, and whether it applies to a debate of theirs now. Never the team's record of
  // openings.
  "improve_setting",
  // The person's presses of Make public that the site kept: the waits of the first shape (0241, identity.read_data_export_publish_waits)
  // and the requests (0296, identity.read_data_export_publish_requests). Never the session that pressed, the digest of the copy
  // pressed on, or the tries.
  "publish_waits",
  // The person's "Email me when it has finished" on a debate or dig that kept failing (0257, identity.read_data_export_finished_mail_wishes):
  // which one, whether a dig, when it was ticked and how it ended. No address.
  "finished_mail_wishes",
  // The ends of the person's debates and digs our team could not continue (0261, identity.read_data_export_run_ends): which one, when,
  // by the team or by itself, and the reason's code. Never the staff member.
  "run_ends",
  // The debates the person asked to delete (0295, debate_deletion.read_data_export): which one, when, how far it got and when it was
  // finished. No words: those are what was deleted.
  "delete_requests",
] as const;
export type RawSection = typeof RAW_SECTIONS[number];
export type RawExportRows = Readonly<Record<RawSection, unknown>>;

export interface DataExportSourcePort {
  readRaw(exportId: string, workerId: string): Promise<RawExportRows>;
}

export interface OwnerViewPort {
  runKeyPresent(runId: string): Promise<boolean>;
  runRemovedByCheck(runId: string): Promise<boolean>;
  readSynthesisChecks(ownerRef: string, answerId: string): Promise<readonly SynthesisCheckEntry[]>;
  readPublicationReviews(ownerRef: string, runId: string, answerId: string): Promise<readonly PublicationReviewEntry[]>;
  /** The stored versions of the debate's answer the archive may hold, by update id: never a visitor's that the public page does not show. */
  readExportableVersions(ownerRef: string, runId: string): Promise<ReadonlySet<string>>;
  readRun(ownerRef: string, runId: string): Promise<unknown>;
  readRunAnswer(ownerRef: string, runId: string): Promise<unknown | null>;
  readAnswer(ownerRef: string, answerId: string, version: number): Promise<unknown>;
  readInspection(ownerRef: string, answerId: string, version: number): Promise<unknown>;
  readLedgerDigest(ownerRef: string, answerId: string): Promise<unknown>;
  readStory(ownerRef: string, answerId: string): Promise<unknown>;
  readDisclosure(ownerRef: string, answerId: string): Promise<unknown>;
  readNode(ownerRef: string, answerId: string, nodeId: string): Promise<unknown>;
  /** Side-by-side C9: the newest run of a re-admitted debate (`core.resolve_run_ref`), the id itself otherwise. */
  resolveRunRef(runId: string): Promise<string>;
}

export type UserDekField = "user.email_ciphertext" | "user.recovery_email_ciphertext" | "user.phone_ciphertext";
export type SupportKeyHandle = Readonly<{ kind: "session" | "case" | "conversation"; ref: string }>;
export type SupportContentContext = Readonly<Record<string, unknown>>;
/** 0132's carriers the archive opens. A page's text (identity.web_page_text) and a path's pack are never among them. */
export type WebExportCarrier = "identity.web_search" | "identity.web_page" | "identity.web_reading" | "identity.web_extract" | "identity.web_shown_quote";
export type RunContentItem = Readonly<{ carrier: WebExportCarrier | DigExportCarrier; primaryKey: string; envelope: unknown }>;
export type RunRecordOpened = Readonly<{ opened: true; value: unknown }> | Readonly<{ opened: false }>;
export interface ExportDecryptors {
  /** A report's own words, under its debate's publication key (0151). Throws when they cannot be opened: an export refuses rather than leave them out. */
  openPublicFlag(publicationRef: string, runId: string, envelope: unknown): Promise<unknown>;
  openUserField(userId: string, field: UserDekField, envelope: unknown): Promise<string>;
  openRecord(aad: RecordAad, ciphertext: Buffer): string;
  openSupport(keyRef: SupportKeyHandle, wrapped: Buffer, context: SupportContentContext, ciphertext: Buffer): Promise<string>;
  /** One debate's sealed web values or dig records, opened under its run key in one content lease, in order; null when the
   * debate's private content was erased meanwhile (./run-content.ts). */
  openRunContent(runId: string, items: readonly RunContentItem[]): Promise<readonly unknown[] | null>;
  /**
   * One run's dig records, opened in one content lease, record by record: `{ opened: false }` for a record that does not
   * authenticate under the run's key; null when the run's private content was erased; throws on any other fault
   * (./run-content.ts runRecordsOpener). Absent: an export that holds a sealed dig record fails rather than leave its text out.
   */
  openRunRecords?(runId: string, items: readonly RunContentItem[]): Promise<readonly RunRecordOpened[] | null>;
  /**
   * V4 start step, Task 39e: one part of a question not started yet, opened with the question's own key under the claim's account
   * (../saved-questions/service.ts savedQuestionOpener); null when its key is gone (the question is deleted in effect); throws when a
   * key that is there does not open. Absent (Task 39e ruling): an export that holds such a question fails rather than leave it out.
   */
  openSavedQuestion?(userId: string, ownerRef: string, id: string, column: "title" | "content", envelope: unknown): Promise<string | null>;
}

export { DataExportBuildError };

// Each array is the finite set of raw columns that may reach an archive projection.
// Ciphertext members are replaced with their plaintext names before serialization.
export const KEEP_COLUMNS = {
  user: ["pseudonym", "email_ciphertext", "recovery_email_ciphertext", "phone_ciphertext", "phone_source", "phone_verification_status", "state", "created_at", "adult_affirmed_at"],
  channels: ["channel_type", "address_ciphertext", "state", "verified_at"],
  registration_region: ["country_code", "us_state"],
  age_checks: ["outcome", "min_age_applied", "rule_version", "context", "checked_at", "country_code"],
  erasure_requests: ["requested_at", "execute_at", "status"],
  mfa_factors: ["factor_type", "state", "created_at", "verified_at", "revoked_at", "last_accepted_step"],
  passkey_credentials: ["label", "device_type", "transports", "created_at", "last_used_at"],
  recovery_codes: ["unused_count", "generated_at"],
  sessions: ["created_at", "last_seen_at", "idle_expires_at", "absolute_expires_at", "last_mfa_at", "revoked_at"],
  social_identities: ["provider", "issuer", "subject", "created_at", "revoked_at"],
  email_change_requests: ["issued_at", "new_email_ciphertext", "outcome", "closed_at"],
  recovery_email_requests: ["issued_at", "candidate_ciphertext", "outcome", "closed_at"],
  recovery_requests: ["kind", "at", "state"],
  runs: ["as_of", "composition_budget_tier", "depth_params", "plan_tier", "role_rotation"],
  erasure_tombstones: ["completed_at"],
  visibility_events: ["state", "occurred_at"],
  legal_acceptances: ["kind", "document_version", "document_sha256", "locale", "surface", "accepted_at", "evidence_ciphertext", "clauses", "leg"],
  sensitive_data_consents: ["notice_version", "locale", "consented_at"],
  billing: {
    customers: ["customer_id", "created_at", "created_locale"],
    customer_xmoney: ["customer_id", "environment", "xmoney_customer_id", "at"],
    customer_profile_events: ["customer_id", "at", "locale", "profile_ciphertext"],
    quotes: ["plan_id", "kind", "net_micros", "tax_micros", "total_micros", "tax_country", "tax_region", "tax_rate_bp", "tax_status", "tax_name", "quaderno_ref", "created_at", "expires_at", "location_ciphertext", "recurring_total_micros", "currency"],
    subscription_events: ["kind", "at", "plan_id", "period_anchor_at", "xmoney_order_id", "xmoney_customer_id", "card_ref", "data"],
    entitlement_events: ["plan_id", "effective_at", "period_anchor_at", "cause", "month_credit_override_micros", "paid_through", "recorded_at"],
    run_charge_scopes: ["plan_id", "admitted_at", "recorded_at", "funding_kind"],
    charges: ["charge_id", "kind", "attempt", "period_start", "period_end", "net_micros", "tax_micros", "total_micros", "currency", "created_at", "payment_provider", "payment_environment"],
    internal_grants: ["revision", "amount_micros", "day_micros", "week_micros", "starts_at", "expires_at", "funding_approval_ref", "policy_register_version", "revoked_at", "created_at"],
    withdrawal_owner_settlements: ["dashboard_refund_micros", "settled_at"],
    charge_events: ["charge_id", "kind", "at", "payment_provider", "payment_environment", "provider_payment_id", "refunds_transaction_id", "amount_micros", "error_code", "provider_created_at"],
    quote_uses: ["used_at", "charge_id"],
    invoice_intents: ["charge_id", "kind", "issuer", "requested_at"],
    invoices: ["charge_id", "kind", "issuer", "external_ref", "series", "number", "url", "total_micros", "at"],
    location_evidence: ["charge_id", "ip_country", "declared_country", "card_country", "verdict", "ip_ciphertext", "at"],
  },
  support_sessions: ["language", "state", "created_at", "consent_own_context_at", "shredded_at"],
  support_messages: ["role", "content_ciphertext", "outcome", "received_at", "first_token_at", "completed_at", "rating"],
  support_cases: ["language", "created_at", "state", "summary_at", "shredded_at", "transcript_snapshot_ciphertext", "summary_ciphertext"],
  support_case_events: ["from_state", "to_state", "at"],
  support_case_messages: ["role", "content_ciphertext", "at"],
  support_ratings: ["rating", "at"],
  support_key_states: ["kind", "ref", "destroyed_at"],
  // A saved help chat conversation (0252): its reference, language and times; its turns are opened in collectSupport.
  help_chats: ["reference", "language", "started_at", "last_message_at"],
  audit_events: ["event_type", "occurred_at"],
  threat_reports: ["question", "kept_at"],
  page_reading_level: ["reading_level", "updated_at"],
  debate_visits: ["run_id", "seen_at", "items"],
  dig_links: ["parent_run_id", "child_run_id", "places", "mode", "created_at"],
  // 0132's read_web_evidence lists, per debate. Left out (README W2): a search's charge_micros (a cost record, C5), a
  // page's keyed text_digest and text_chars, and the packs; `content` is each row's envelope, opened under the run's key.
  web_evidence: {
    searches: ["search_id", "path_ref", "side", "language_kind", "language", "country", "look_back", "outcome", "result_count", "searched_at", "content"],
    pages: ["page_id", "search_id", "rank", "read_depth", "text_state", "found_at", "content"],
    readings: ["reading_id", "page_id", "reader", "maker", "outcome", "grade", "read_at", "content"],
    extracts: ["extract_id", "page_id", "path_ref", "label", "found_by", "created_at", "content"],
    picks: ["path_ref", "rank", "page_id"],
    researched: ["page_id", "path_ref", "chosen_at", "outcome", "settled_at"],
  },
  // 0133's investigation_json, and its reserve events.
  ask_clarify_calls: ["recorded_at"],
  pre_start_calls: ["recorded_at", "kind"],
  investigations: {
    investigation: ["investigation_id", "root_run_id", "state", "opened_at", "last_activity_at", "closed_at", "report_version", "members", "closings"],
    members: ["run_id", "parent_run_id", "places", "mode", "joined_at"],
    closings: ["report_version", "closed_at", "reopened_at", "report_ref", "report_written_at"],
  },
  reserve_events: ["event_no", "kind", "amount_micros", "investigation_id", "report_version", "blocked_window", "blocked_until", "recorded_at"],
  // V4 start step, Task 39e: 0162's reader, per question. Its title and revision are not exported; the content is opened, then read.
  saved_questions: ["saved_question_id", "content_ciphertext", "created_at", "updated_at"],
  // 0194's reader, per upvote. The archive names the debate by its public reference; nothing about the account is kept.
  public_debate_upvotes: ["publication_ref", "created_at"],
  // 0196's reader, per attempt. "opened_by" is a word (SITE or STAFF); an attempt still running has no end and no outcome.
  dig_attempts: ["dig_run_id", "step", "attempt", "opened_by", "opened_at", "ended_at", "outcome"],
  // 0198's reader, per wish. No address and no report text are kept with a wish.
  report_mail_wishes: ["run_id", "public", "report_version", "requested_at", "outcome", "settled_at"],
  // 0200's reader: the switch as the account last set it (no row: never changed, so on), and per session its two sign-in steps.
  email_code_setting: ["enabled", "changed_at"],
  sign_in_steps: ["session_id", "first_step", "second_step", "passkey_id", "recorded_at"],
  // 0201's reader, per passkey born new.
  new_passkeys: ["passkey_id", "added_in_session", "created_at", "trusted_from", "vouched_at"],
  // 0208's reader, per remembered browser.
  remembered_devices: ["device_id", "second_step", "created_at", "expires_at", "last_used_at", "sessions"],
  // 0241's two readers: the "Help us improve" setting (one row), and per wait of a Publish.
  improve_setting: ["applies_to_a_debate_now", "state", "turned_off_at", "changed_at"],
  publish_waits: ["run_id", "asked_at", "state", "ended_at", "refusal"],
  // 0257's reader, per tick. No address is kept with a tick.
  finished_mail_wishes: ["run_id", "dig", "requested_at", "outcome", "settled_at"],
  // 0261's reader, per ended debate or dig. No staff member is kept here.
  run_ends: ["run_id", "ended_at", "ended_by", "reason"],
  // 0295's reader, per Delete the person asked for.
  delete_requests: ["run_id", "asked_at", "state", "finished_at"],
  ...DIG_KEEP_COLUMNS,
} as const;

type BillingKey = keyof typeof KEEP_COLUMNS.billing;

function plain(source: Row, cipher: string, outputName: string, value: string | null): Row {
  const { [cipher]: _discard, ...rest } = source;
  return { ...rest, [outputName]: value };
}

function bytes(value: unknown): Buffer {
  if (typeof value !== "string") throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  return Buffer.from(value, "base64");
}

function object(value: unknown): RawRow {
  return value === null ? {} : row(value);
}

// PostgreSQL jsonb renders timestamptz in the database session's offset.
// Normalize timestamp fields after collection, including owner reads, while
// leaving user-authored text intact and retaining PostgreSQL's microseconds.
function timestampField(name: string): boolean {
  return name === "at" || name === "as_of" || name === "period_start" || name === "period_end"
    || name === "paid_through" || name === "hold_until" || name === "waits_until" || name === "blocked_until"
    || /(?:_at|_as_of|At|AsOf)$/.test(name);
}

function utcTimestampStrings<T>(value: T, field?: string): T {
  if (typeof value === "string") {
    if (field === undefined || !timestampField(field)) return value;
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?([+-]\d{2}:\d{2})$/.exec(value);
    if (match === null) return value;
    const instant = Date.parse(value);
    if (!Number.isFinite(instant)) return value;
    const fraction = (match[2] ?? "").padEnd(3, "0");
    return `${new Date(instant).toISOString().slice(0, 19)}.${fraction}Z` as T;
  }
  if (Array.isArray(value)) return value.map((item) => utcTimestampStrings(item, field)) as T;
  if (value === null || value instanceof Date || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, utcTimestampStrings(item, key)])) as T;
}

function nodeIds(answer: unknown): string[] {
  const value = object(answer).nodes;
  if (!Array.isArray(value)) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
  return value.map((node: unknown) => typeof node === "string" ? node : string(row(node).node_id));
}

function answerInfo(value: unknown): { id: string; version: number } {
  const answer = row(value);
  const id = answer.answer_id;
  const version = answer.answer_version;
  if (typeof id !== "string" || typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
  }
  return { id, version };
}

async function openedUser(decrypt: ExportDecryptors, userId: string, field: UserDekField, envelope: unknown): Promise<string | null> {
  return envelope == null ? null : decrypt.openUserField(userId, field, envelope);
}

function openedRecord(decrypt: ExportDecryptors, source: RawRow, column: string, aad: RecordAad): string | null {
  return source[column] == null ? null : decrypt.openRecord(aad, bytes(source[column]));
}

// SPEC-v11 row C7 (V-42): null when the run has no row; otherwise exactly C7's keys, each role projected to its three.
function roleRotation(value: unknown): RoleRotation | null {
  if (value === null) return null;
  const source = row(value);
  const role = (name: string) => {
    const item = row(source[name]);
    return { provider_ref: string(item.provider_ref), model_id: string(item.model_id), maker: string(item.maker) };
  };
  const eligible = source.eligible_model_ids;
  if (!Array.isArray(eligible)) throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  return { rule: string(source.rule), writer: role("writer"), checker: role("checker"), storyteller: role("storyteller"),
    story_checker: role("story_checker"), eligible_model_ids: eligible.map(string), created_at: string(source.created_at) };
}

/**
 * Side-by-side C9 (review): the newest run of `runId`'s re-admission chain. A chain `core.resolve_run_ref` refuses
 * (RUN_SUPERSESSION_CHAIN_INVALID, more than 16 hops) must not fail the person's whole export: the run is exported as
 * itself — it is their own data, so over-including is safe — and one content-free code line is printed. Every other
 * failure still fails the export.
 */
async function newestRunOf(ownerView: OwnerViewPort, runId: string): Promise<string> {
  try {
    return await ownerView.resolveRunRef(runId);
  } catch (error) {
    if (!(error instanceof TypedDomainError) || error.code !== "RUN_SUPERSESSION_CHAIN_INVALID") throw error;
    console.error(JSON.stringify({ event: "api.data_export.run_ref_chain_invalid", code: error.code }));
    return runId;
  }
}

const isReportRun = (depth: unknown): boolean => typeof depth === "object" && depth !== null && !Array.isArray(depth) && Object.hasOwn(depth, PUBLIC_REPORT_CARRIER_MARK);

/**
 * The debates in the account's order, and for each of its runs the run exported in its place: a run that was later admitted
 * again as a new run is exported as that newest run, so a dig's records about the old run still find their debate.
 */
async function collectDebates(raw: RawExportRows, ownerView: OwnerViewPort, ownerRef: string): Promise<{ entries: DebateEntry[]; newestOf: Map<string, string> }> {
  const tombstones = new Map(rows(raw.erasure_tombstones).map((item) => [string(item.run_id), string(item.completed_at)]));
  const visibility = rows(raw.visibility_events);
  const entries: DebateEntry[] = [];
  const newestOf = new Map<string, string>();
  for (const run of rows(raw.runs)) {
    const reference = string(run.run_id);
    // Side-by-side C9: a run a re-admission superseded never ran; its newest run is exported in its place.
    const newest = await newestRunOf(ownerView, reference);
    newestOf.set(reference, newest);
    if (newest !== reference) continue;
    const history = visibility.filter((item) => item.run_id === reference).map((item) => ({ state: string(item.state), at: string(item.occurred_at) }));
    const deletedAt = tombstones.get(reference) ?? null;
    const base = {
      reference, created_at: string(run.as_of), deleted_at: deletedAt,
      tier: run.composition_budget_tier, depth: run.depth_params, plan_tier: run.plan_tier,
      state: null as unknown, visibility_history: history,
      role_rotation: roleRotation(Object.hasOwn(run, "role_rotation") ? run.role_rotation : undefined),
      // Task 56h-port: a run made to carry the person's report of a public debate says so (its depth_params carry the mark naming the debate).
      ...(isReportRun(run.depth_params) ? { kind: "PUBLIC_REPORT_RUN" as const } : {}),
    };
    if (deletedAt !== null || await ownerView.runRemovedByCheck(reference) || !await ownerView.runKeyPresent(reference)) {
      entries.push({ ...base, content_status: "UNRECOVERABLE" });
      continue;
    }
    const runView = await ownerView.readRun(ownerRef, reference);
    if (runView === null) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
    const runAnswer = await ownerView.readRunAnswer(ownerRef, reference);
    const answers: NonNullable<DebateEntry["answers"]>[number][] = [];
    if (runAnswer !== null) {
      const { id, version: lastVersion } = answerInfo(runAnswer);
      const versions: { version: number; answer: unknown; inspection: unknown; nodes: Readonly<Record<string, unknown>> }[] = [];
      for (let version = 1; version <= lastVersion; version++) {
        const answer = await ownerView.readAnswer(ownerRef, id, version);
        const inspection = await ownerView.readInspection(ownerRef, id, version);
        const nodes: Record<string, unknown> = {};
        for (const nodeId of nodeIds(answer)) {
          const node = await ownerView.readNode(ownerRef, id, nodeId);
          if (node == null) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
          nodes[nodeId] = node;
        }
        versions.push({ version, answer, inspection, nodes });
      }
      answers.push({
        answer_id: id, versions,
        synthesis_checks: (await ownerView.readSynthesisChecks(ownerRef, id)).map((check) => ({
          answer_version: check.answer_version, verdict: check.verdict,
          categories: [...check.categories], checked_at: check.checked_at,
        })),
        publication_reviews: await ownerView.readPublicationReviews(ownerRef, reference, id),
        ledger_digest: await ownerView.readLedgerDigest(ownerRef, id),
        story: await ownerView.readStory(ownerRef, id),
        disclosure: await ownerView.readDisclosure(ownerRef, id),
      });
    }
    const view = object(runView);
    if (typeof view.state !== "string" || typeof view.question_line !== "string" || view.question_line.length === 0) {
      throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
    }
    entries.push({ ...base, content_status: "READABLE", state: view.state, question: view.question_line,
      run: runView, run_answer: runAnswer, answers });
  }
  return { entries, newestOf };
}

/**
 * 0132 (Perplexity plan): each debate's web sources, under the archive's names. The sealed values are opened under the
 * debate's run key in one call per debate, as the owner reads it: a deleted debate, one a check removed or one whose key
 * is gone is UNRECOVERABLE (its rows stay, their sealed values null), as collectDebates exports it. The page texts and the
 * packs are never opened (README W1, W2).
 */
async function collectWebSources(raw: RawExportRows, ownerView: OwnerViewPort, decrypt: ExportDecryptors): Promise<WebSourceEntry[]> {
  const tombstoned = new Set(rows(raw.erasure_tombstones).map((item) => string(item.run_id)));
  const keep = KEEP_COLUMNS.web_evidence;
  const entries: WebSourceEntry[] = [];
  for (const item of rows(raw.web_evidence)) {
    const reference = string(item.run_id);
    const web = row(item.web);
    const searches = rows(web.searches), pages = rows(web.pages), readings = rows(web.readings), extracts = rows(web.extracts);
    const picks = rows(web.picks).map((source) => project(source, keep.picks));
    const researched = rows(web.researched).map((source) => project(source, keep.researched));
    const sealed: RunContentItem[] = [];
    const slot = (carrier: WebExportCarrier, source: RawRow, id: string): number =>
      source.content == null ? -1 : sealed.push({ carrier, primaryKey: string(source[id]), envelope: source.content }) - 1;
    const searchSlots = searches.map((source) => slot("identity.web_search", source, "search_id"));
    const pageSlots = pages.map((source) => slot("identity.web_page", source, "page_id"));
    const readingSlots = readings.map((source) => slot("identity.web_reading", source, "reading_id"));
    const extractSlots = extracts.map((source) => slot(source.sealed_as === "identity.web_shown_quote" ? "identity.web_shown_quote" : "identity.web_extract", source, "extract_id"));
    const readable = !tombstoned.has(reference) && !await ownerView.runRemovedByCheck(reference) && await ownerView.runKeyPresent(reference);
    const opened = !readable ? null : sealed.length === 0 ? [] : await decrypt.openRunContent(reference, sealed);
    if (opened !== null && opened.length !== sealed.length) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
    const value = (index: number): unknown => opened === null || index < 0 ? null : opened[index];
    const strip = (source: RawRow, columns: readonly string[], name: string, index: number): Row => {
      const { content: _sealed, ...rest } = project(source, columns);
      return { ...rest, [name]: value(index) };
    };
    /** A quote as every export gives it: the runner's own mark of a complete example is no word of the person's debate, and is left out. */
    const unmarked = (quote: unknown): unknown => {
      if (typeof quote !== "object" || quote === null || !("example" in quote)) return quote;
      const { example: _mark, ...rest } = quote;
      return rest;
    };
    const pathOf = new Map(searches.map((source) => [string(source.search_id), source.path_ref]));
    const topRank = new Map(picks.map((pick) => [string(pick.page_id), pick.rank]));
    entries.push({
      debate_reference: reference, content_status: opened === null ? "UNRECOVERABLE" : "READABLE",
      searches: searches.map((source, index) => strip(source, keep.searches, "words", searchSlots[index]!) as WebSourceEntry["searches"][number]),
      pages: pages.map((source, index) => {
        const { page_id, search_id, rank, read_depth, text_state, found_at, about } = strip(source, keep.pages, "about", pageSlots[index]!);
        return { page_id, search_id, path_ref: pathOf.get(string(search_id)) ?? null, rank, top_rank: topRank.get(string(page_id)) ?? null,
          read_depth, text_state, found_at, about };
      }),
      readings: readings.map((source, index) => strip(source, keep.readings, "line", readingSlots[index]!) as WebSourceEntry["readings"][number]),
      quotes: extracts.map((source, index) => {
        const entry = strip(source, keep.extracts, "quote", extractSlots[index]!);
        return { ...entry, quote: unmarked(entry.quote) } as WebSourceEntry["quotes"][number];
      }),
      added_to_researched: researched,
    });
  }
  return entries;
}

/**
 * V4 start step, Task 39e (saved questions spec 2026-11-04 §3.9): the questions not started yet, each opened with its own key: the question
 * as it reads, the line the AIs read, the answers, the paths and the other suggestions as titles and questions, How wide, Quick look or
 * Thorough, the carry-on tick, and when it was first and last saved. Never a signed reference (each carries a fingerprint of the words),
 * a key name or an envelope. A question whose key is gone is left out; a key that is there but does not open fails the export.
 * Review of Task 76m (privacy policy 3.12, section 10 "Access"): `own_words`, every word of the person's the question keeps, once each,
 * as a save screens them (savedQuestionOwnWords), so also those the paths do not show: in an Undo step, in an own chip of a path the
 * AI combined, and in an own chip of a combine undone before the save (`combined_written`).
 */
async function collectQuestionsNotStarted(raw: RawExportRows, claim: ExportClaim, decrypt: ExportDecryptors): Promise<Row[]> {
  const entries: Row[] = [];
  for (const source of rows(raw.saved_questions)) {
    const { saved_question_id: id, content_ciphertext: envelope, created_at, updated_at } = project(source, KEEP_COLUMNS.saved_questions);
    if (decrypt.openSavedQuestion === undefined) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
    const text = await decrypt.openSavedQuestion(claim.userId, claim.ownerRef, string(id), "content", envelope);
    if (text === null) continue;
    const doc = SavedQuestionDocSchema.parse(savedQuestionFromStore(JSON.parse(text)));
    const { reading, page } = doc;
    const titled = (paths: readonly Readonly<{ title: string; question: string }>[]) => paths.map(({ title, question }) => ({ title, question }));
    entries.push({
      question: page.box.text, read_question: reading.read_line,
      answers: page.sent_goal.answers.map(({ question, answer }) => ({ question, answer })),
      paths: titled(page.plan.paths), other_suggestions: titled(page.plan.more), own_words: [...savedQuestionOwnWords(doc)],
      how_wide: page.width, mode: page.mode, carry_on_to_report: page.carry_on, created_at, saved_at: updated_at
    });
  }
  return entries;
}

/** 0133: the account's investigations, a debate named by its reference as in debates.json (never a run_id key). */
/**
 * Whose runs the account's older dig sections may name. An export never carries another person's internal run ids or their
 * activity: an investigation member that is not one of the person's runs is left out whole, and a dig dug from a run that is not
 * theirs says so in a field of its own, with the public debate's reference when a contribution of theirs names one.
 */
type OwnRuns = Readonly<{ own: (runId: string) => boolean; publicDebateOf: (digRunId: string) => string | null }>;

function ownRunsOf(raw: RawExportRows): OwnRuns {
  const ids = new Set(rows(raw.runs).map((run) => string(run.run_id)));
  // 0137's reader: an empty list stands for a fixture from before it, as in ./digs.ts.
  const answer = Array.isArray(raw.public_debates) && raw.public_debates.length === 0 ? null : row(raw.public_debates);
  const named = new Map((answer === null ? [] : rows(answer.public_contributions))
    .map((contribution) => [string(contribution.dig_run_id), string(contribution.publication_ref)]));
  return { own: (runId) => ids.has(runId), publicDebateOf: (digRunId) => named.get(digRunId) ?? null };
}

/** Where a dig of the person's was dug from, without naming a run that is not theirs. */
function dugFrom(owned: OwnRuns, digRunId: string, parentRunId: string): Row {
  return owned.own(parentRunId) ? { dug_from_reference: parentRunId }
    : { dug_from_reference: null, dug_from_a_debate_not_yours: true, public_debate_reference: owned.publicDebateOf(digRunId) };
}

function collectInvestigations(raw: RawExportRows, owned: OwnRuns): Row[] {
  const keep = KEEP_COLUMNS.investigations;
  return rows(raw.investigations).map((source) => {
    const { root_run_id, members, closings, ...investigation } = project(source, keep.investigation);
    const { investigation_id, state, opened_at, last_activity_at, closed_at, report_version } = investigation;
    return {
      investigation_id, root_debate_reference: string(root_run_id), state, opened_at, last_activity_at, closed_at, report_version,
      // Another person's dig on the person's public debate is a member too; it is theirs, so it is left out whole.
      members: rows(members).map((member) => project(member, keep.members)).filter((member) => owned.own(string(member.run_id))).map((member) => {
        const { run_id, parent_run_id, places, mode, joined_at } = member;
        const from = parent_run_id === null ? { dug_from_reference: null } : dugFrom(owned, string(run_id), string(parent_run_id));
        return { debate_reference: string(run_id), ...from, places, mode, joined_at };
      }),
      report_versions: rows(closings).map((closing) => {
        const { report_ref, ...rest } = project(closing, keep.closings);
        return { report_version: rest.report_version, closed_at: rest.closed_at, reopened_at: rest.reopened_at,
          report_reference: report_ref, report_written_at: rest.report_written_at };
      }),
    };
  });
}

async function collectSupport(raw: RawExportRows, decrypt: ExportDecryptors): Promise<ExportSnapshot["support"]> {
  const keyStates = new Map(rows(raw.support_key_states).map((item) => [`${string(item.kind)}:${string(item.ref)}`, item]));
  const messages = rows(raw.support_messages);
  const caseMessages = rows(raw.support_case_messages);
  const caseEvents = rows(raw.support_case_events);
  const ratings = new Map(rows(raw.support_ratings).map((item) => [string(item.message_id), item]));
  const sessions: SupportSessionEntry[] = [];
  for (const source of rows(raw.support_sessions)) {
    const reference = string(source.session_id);
    const key = keyStates.get(`session:${reference}`);
    const unrecoverable = source.shredded_at != null || key?.destroyed_at != null;
    const outputMessages: Row[] = [];
    if (!unrecoverable) {
      for (const message of messages.filter((item) => item.session_id === reference)) {
        if (!key?.wrapped_key) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
        const messageId = string(message.message_id);
        const content = await decrypt.openSupport({ kind: "session", ref: reference }, bytes(key.wrapped_key),
          { kind: "session-message", sessionId: reference, messageId, role: message.role, outcome: message.outcome, purpose: "content" }, bytes(message.content_ciphertext));
        const projected = plain(project(message, KEEP_COLUMNS.support_messages), "content_ciphertext", "content", content);
        const rating = ratings.get(messageId);
        outputMessages.push(rating ? { ...projected, rating: rating.rating, rating_at: rating.at } : projected);
      }
    }
    sessions.push({ ...project(source, KEEP_COLUMNS.support_sessions), reference,
      content_status: unrecoverable ? "UNRECOVERABLE" : "READABLE", messages: outputMessages });
  }
  const cases: SupportCaseEntry[] = [];
  for (const source of rows(raw.support_cases)) {
    const reference = string(source.case_id);
    const key = keyStates.get(`case:${reference}`);
    const unrecoverable = source.shredded_at != null || key?.destroyed_at != null;
    const outputMessages: Row[] = [];
    let output: Row = project(source, KEEP_COLUMNS.support_cases);
    if (!unrecoverable) {
      output = plain(output, "transcript_snapshot_ciphertext", "transcript_snapshot", null);
      output = plain(output, "summary_ciphertext", "summary", null);
      const hasContent = source.transcript_snapshot_ciphertext != null || source.summary_ciphertext != null || caseMessages.some((item) => item.case_id === reference);
      if (hasContent && !key?.wrapped_key) throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED");
      const wrapped = key?.wrapped_key == null ? null : bytes(key.wrapped_key);
      if (source.transcript_snapshot_ciphertext != null && wrapped) {
        const transcript = await decrypt.openSupport({ kind: "case", ref: reference }, wrapped,
          { kind: "case-snapshot", caseId: reference, purpose: "transcript" }, bytes(source.transcript_snapshot_ciphertext));
        output = plain(output, "transcript_snapshot_ciphertext", "transcript_snapshot", transcript);
      }
      if (source.summary_ciphertext != null && wrapped) {
        const summary = await decrypt.openSupport({ kind: "case", ref: reference }, wrapped,
          { kind: "case-summary", caseId: reference, purpose: "summary" }, bytes(source.summary_ciphertext));
        output = plain(output, "summary_ciphertext", "summary", summary);
      }
      for (const message of caseMessages.filter((item) => item.case_id === reference)) {
        const content = await decrypt.openSupport({ kind: "case", ref: reference }, wrapped!,
          { kind: "case-message", caseId: reference, messageId: string(message.case_message_id), role: message.role, purpose: "content" }, bytes(message.content_ciphertext));
        outputMessages.push(plain(project(message, KEEP_COLUMNS.support_case_messages), "content_ciphertext", "content", content));
      }
    } else {
      const { transcript_snapshot_ciphertext: _transcript, summary_ciphertext: _summary, ...rest } = output;
      output = rest;
    }
    cases.push({ ...output, reference, content_status: unrecoverable ? "UNRECOVERABLE" : "READABLE",
      events: caseEvents.filter((item) => item.case_id === reference).map((item) => project(item, KEEP_COLUMNS.support_case_events)),
      messages: outputMessages });
  }
  return { sessions, cases, help_chats: await collectHelpChats(raw, decrypt) };
}

/** What a saved turn keeps beside its text: its place, who wrote it, how the message was answered and when. */
const HELP_CHAT_TURN_COLUMNS = ["seq", "role", "outcome", "at"] as const;

function idList(value: unknown): string[] {
  if (!Array.isArray(value)) throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  return value.map(string);
}

function hex(value: unknown): Buffer {
  if (typeof value !== "string" || !/^(?:[0-9a-f]{2})*$/u.test(value)) throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  return Buffer.from(value, "hex");
}

/**
 * The account's saved help chat conversations (0252), oldest first, each turn opened under the conversation's own key: the
 * person's text (masked as it was saved) and what the helper showed, with the ids of the articles and buttons it offered and its
 * link. A turn that does not open fails the export rather than leave it out.
 */
async function collectHelpChats(raw: RawExportRows, decrypt: ExportDecryptors): Promise<Row[]> {
  const output: Row[] = [];
  for (const source of rows(raw.help_chats)) {
    const conversationId = string(source.id);
    const wrapped = hex(source.wrapped_key);
    const turns: Row[] = [];
    for (const turn of rows(source.turns)) {
      const role = turn.role;
      if (role !== "person" && role !== "helper") throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
      const text = await decrypt.openSupport({ kind: "conversation", ref: conversationId }, wrapped,
        { kind: "conversation-turn", conversationId, turnId: string(turn.turn_id), role, outcome: string(turn.outcome), purpose: "content" },
        hex(turn.content));
      const kept = project(turn, HELP_CHAT_TURN_COLUMNS);
      if (role === "person") { turns.push({ ...kept, text }); continue; }
      const shown = row(JSON.parse(text) as unknown);
      turns.push({ ...kept, text: string(shown.text), sources: idList(shown.sources), actions: idList(shown.actions),
        link: shown.link === undefined ? null : string(shown.link) });
    }
    output.push({ ...project(source, KEEP_COLUMNS.help_chats), turns });
  }
  return output;
}

async function collectBilling(rawBilling: unknown, decrypt: ExportDecryptors): Promise<ExportSnapshot["billing"]> {
  const input = row(rawBilling);
  const keys = Object.keys(KEEP_COLUMNS.billing) as BillingKey[];
  if (Object.keys(input).length !== keys.length || keys.some((key) => !Object.hasOwn(input, key))) {
    throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
  }
  const result: Record<string, Row[]> = {};
  for (const key of keys) {
    result[key] = [];
    for (const source of rows(input[key])) {
      let output: Row = project(source, KEEP_COLUMNS.billing[key]);
      if (key === "customer_profile_events") output = plain(output, "profile_ciphertext", "profile",
        openedRecord(decrypt, source, "profile_ciphertext", { table: "billing.customer_profile_event", column: "profile_ciphertext", rowId: string(source.customer_id) }));
      if (key === "quotes") output = plain(output, "location_ciphertext", "location",
        openedRecord(decrypt, source, "location_ciphertext", { table: "billing.quote", column: "location_ciphertext", rowId: string(source.quote_id) }));
      if (key === "location_evidence") output = plain(output, "ip_ciphertext", "ip",
        openedRecord(decrypt, source, "ip_ciphertext", { table: "billing.location_evidence", column: "ip_ciphertext", rowId: string(source.charge_id) }));
      if (key === "run_charge_scopes") output = { ...output, reference: string(source.run_id) };
      result[key]!.push(output);
    }
  }
  return result as ExportSnapshot["billing"];
}

export async function collectSnapshot(input: {
  claim: ExportClaim; workerId: string; source: DataExportSourcePort; ownerView: OwnerViewPort;
  decrypt: ExportDecryptors; now: () => Date;
}): Promise<ExportSnapshot> {
  let raw: RawExportRows;
  try {
    raw = await input.source.readRaw(input.claim.exportId, input.workerId);
    const keys = Object.keys(row(raw));
    if (keys.length !== RAW_SECTIONS.length || RAW_SECTIONS.some((section) => !Object.hasOwn(raw, section))) {
      throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED");
    }
  } catch (error) {
    throw new DataExportBuildError("DATA_EXPORT_SOURCE_FAILED", error);
  }
  try {
    const { claim, decrypt } = input;
    const owned = ownRunsOf(raw);
    let account = project(row(raw.user), KEEP_COLUMNS.user);
    const email = await openedUser(decrypt, claim.userId, "user.email_ciphertext", row(raw.user).email_ciphertext);
    account = plain(account, "email_ciphertext", "email", email);
    account = plain(account, "recovery_email_ciphertext", "recovery_email",
      await openedUser(decrypt, claim.userId, "user.recovery_email_ciphertext", row(raw.user).recovery_email_ciphertext));
    account = plain(account, "phone_ciphertext", "phone",
      await openedUser(decrypt, claim.userId, "user.phone_ciphertext", row(raw.user).phone_ciphertext));
    const channels: Row[] = [];
    for (const source of rows(raw.channels)) {
      const field: UserDekField = source.channel_type === "email" ? "user.email_ciphertext" : "user.recovery_email_ciphertext";
      channels.push(plain(project(source, KEEP_COLUMNS.channels), "address_ciphertext", "address",
        await openedUser(decrypt, claim.userId, field, source.address_ciphertext)));
    }
    const emailChanges: Row[] = [];
    for (const source of rows(raw.email_change_requests)) emailChanges.push(plain(project(source, KEEP_COLUMNS.email_change_requests), "new_email_ciphertext", "new_email",
      await openedUser(decrypt, claim.userId, "user.email_ciphertext", source.new_email_ciphertext)));
    const recoveryEmailChanges: Row[] = [];
    for (const source of rows(raw.recovery_email_requests)) recoveryEmailChanges.push(plain(project(source, KEEP_COLUMNS.recovery_email_requests), "candidate_ciphertext", "candidate",
      await openedUser(decrypt, claim.userId, "user.recovery_email_ciphertext", source.candidate_ciphertext)));
    const legalAcceptances: Row[] = [];
    for (const source of rows(raw.legal_acceptances)) legalAcceptances.push(plain(project(source, KEEP_COLUMNS.legal_acceptances), "evidence_ciphertext", "evidence",
      openedRecord(decrypt, source, "evidence_ciphertext", { table: "legal.acceptance", column: "evidence_ciphertext", rowId: string(source.acceptance_id) })));
    // 0157: one object from identity.read_data_export_moderation (an empty list in a fixture that predates it).
    const moderation: RawRow = Array.isArray(raw.moderation) && raw.moderation.length === 0 ? {} : row(raw.moderation);
    const listOf = (value: unknown): RawRow[] => value === undefined ? [] : rows(value);
    const answers = listOf(moderation.report_answers);
    const reportsYouMade: Row[] = [];
    for (const source of rows(raw.public_flags)) {
      // Null once the six months are over: only the record of the report stays.
      const words = source.content == null ? null : await decrypt.openPublicFlag(string(source.publication_ref), string(source.run_id), source.content) as Readonly<{ where?: unknown; claim?: unknown }>;
      // 0157 (D4): how a person closed it, and which mails told you; matched to the report by debate and time.
      const answer = answers.find((candidate) => candidate.publication_ref === source.publication_ref && new Date(string(candidate.created_at)).getTime() === new Date(string(source.created_at)).getTime());
      reportsYouMade.push({ debate_reference: string(source.publication_ref), made_at: source.created_at, outcome: source.state, closed_at: source.dismissed_at ?? null, where: words?.where ?? null, what_you_wrote: words?.claim ?? null,
        closed_as: answer?.closed_as ?? null, emails: listOf(answer?.emails).map(({ kind, emailed_at }) => ({ kind, emailed_at: emailed_at ?? null })) });
    }
    // 0157 (D1): each statement of reasons in full; the facts a person wrote and the automatic hide's quote opened under the debate's key.
    const moderationNotices: Row[] = [];
    for (const source of listOf(moderation.statements)) {
      const runId = source.run_id == null ? null : string(source.run_id);
      const opened = async (envelope: unknown, field: "facts" | "quote"): Promise<unknown> => envelope == null || runId === null ? null
        : ((await decrypt.openPublicFlag(string(source.publication_ref), runId, envelope)) as Record<string, unknown> | null)?.[field] ?? null;
      const facts: unknown[] = [];
      for (const envelope of Array.isArray(source.facts) ? source.facts : []) { const text = await opened(envelope, "facts"); if (text !== null) facts.push(text); }
      moderationNotices.push({ kind: source.kind, debate_reference: string(source.publication_ref), happened_at: source.happened_at, piece_kind: source.piece_kind ?? null,
        ground: source.ground ?? null, places: listOf(source.places).map(({ piece_kind, pointer }) => ({ piece_kind, pointer })), facts, facts_deleted: source.facts_deleted === true,
        quote: await opened(source.quote, "quote"), emailed_at: source.emailed_at ?? null });
    }
    const earlierNotices: Row[] = listOf(moderation.earlier_notices).map(({ kind, publication_ref, happened_at, emailed_at }) => ({ kind, debate_reference: string(publication_ref), happened_at, emailed_at: emailed_at ?? null }));
    const simple = <K extends Exclude<RawSection, "billing" | "web_evidence" | "investigations" | "public_flags" | "moderation" | "saved_questions" | "help_chats" | typeof DIG_RAW_SECTIONS[number]>>(section: K): Row[] => rows(raw[section]).map((source) => project(source, KEEP_COLUMNS[section]));
    return utcTimestampStrings({
      exportId: claim.exportId, userId: claim.userId, locale: claim.locale,
      requestedAt: claim.requestedAt, generatedAt: input.now(), recipient: email ?? "",
      account: {
        account, channels,
        registration_region: raw.registration_region == null ? null : project(row(raw.registration_region), KEEP_COLUMNS.registration_region),
        age_checks: simple("age_checks"), erasure_requests: simple("erasure_requests"),
        kept_questions: simple("threat_reports"),
        // V4 account memory (0131). A debate is named by its reference, as debates.json names it; a visit's items are
        // the [{item, word}] pairs 0131's reader writes.
        reading_level: raw.page_reading_level == null ? null : project(row(raw.page_reading_level), KEEP_COLUMNS.page_reading_level),
        debate_visits: simple("debate_visits").map(({ run_id, seen_at, items }) => ({ debate_reference: string(run_id), seen_at, items: rows(items) })),
        dig_links: simple("dig_links").map(({ parent_run_id, child_run_id, places, mode, created_at }) => ({
          debate_reference: string(child_run_id), ...dugFrom(owned, string(child_run_id), string(parent_run_id)), places, mode, created_at
        })),
        // The Perplexity plan's investigations (0133): each with its members (the root, then each dig and the debate it
        // was dug from) and its report versions; and the person's reserve, as its event list.
        investigations: collectInvestigations(raw, owned),
        reserve_events: simple("reserve_events"),
        question_readings: simple("ask_clarify_calls"),
        before_start_readings: simple("pre_start_calls"),
        reports_you_made: reportsYouMade,
        moderation_notices: moderationNotices,
        earlier_moderation_notices: earlierNotices,
        // V4 start step, Task 39e: the questions not started yet (never `kept_questions`, the threat reports' name: until the
        // migration that drops them, rows an earlier question check kept are still exported there while the sweep has not erased them).
        questions_not_started: await collectQuestionsNotStarted(raw, claim, decrypt),
        // 0194: the public debates the person upvoted, oldest first as the reader gives them; named as reports_you_made names a debate.
        debates_you_upvoted: simple("public_debate_upvotes").map(({ publication_ref, created_at }) => ({ debate_reference: string(publication_ref), upvoted_at: created_at })),
        // 0196: each later attempt of a public dig's last step, oldest first as the reader gives them; the dig named as debate_visits names a debate.
        dig_attempts: simple("dig_attempts").map(({ dig_run_id, step, attempt, opened_by, opened_at, ended_at, outcome }) => ({
          dig_reference: string(dig_run_id), step, attempt, opened_by, opened_at, ended_at, outcome
        })),
        // 0198: each report the person asked to get by email, oldest first: the debate, the version, when, and how it ended (null: waiting).
        reports_by_email: simple("report_mail_wishes").map(({ run_id, public: onPage, report_version, requested_at, outcome, settled_at }) => ({
          debate_reference: string(run_id), public_report: onPage === true, report_version, asked_at: requested_at, outcome, settled_at })),
        // 0241: the "Help us improve" choice: on or off, since when it is off, when the person last changed it (null: never, so on),
        // and whether it applies to a debate of theirs now (one whose AI work is not public). Not whether Settings draws the switch,
        // which also hangs on the plan and the server's setting.
        help_us_improve: simple("improve_setting")[0] ?? null,
        // 0241, 0296: each press of Make public the site kept, by the account that pressed, the first shape's waits before the requests:
        // the debate, when they pressed, how far it is or how it ended, when, and a refusal's statement of reasons (codes only).
        publish_waits: simple("publish_waits").map(({ run_id, asked_at, state, ended_at, refusal }) => ({
          debate_reference: string(run_id), pressed_at: asked_at, state, ended_at, refusal })),
        // 0257: each debate or dig the person asked to be emailed about once it has finished, oldest first: which one, whether a dig,
        // when they ticked it, and how it ended (null: waiting; SENT, DROPPED or GAVE_UP).
        emails_when_finished: simple("finished_mail_wishes").map(({ run_id, dig, requested_at, outcome, settled_at }) => ({
          debate_reference: string(run_id), dig: dig === true, ticked_at: requested_at, outcome, settled_at })),
        // 0261: each debate or dig of the person's that our team ended because it could not continue, oldest first: which one, when, by
        // the team (TEAM) or by itself (FIFTH_REOPEN, YEAR), and the reason's code. Its AI calls were all taken out of the quota.
        debates_ended: simple("run_ends").map(({ run_id, ended_at, ended_by, reason }) => ({
          debate_reference: string(run_id), ended_at, ended_by, reason })),
        // 0295: each debate the person asked to delete, oldest first: which one, when, how far it got
        // (MARKING, MARKED: nobody can read it any more, DONE, or WENT_PUBLIC: it was public, so it stayed) and when it was finished.
        delete_requests: simple("delete_requests").map(({ run_id, asked_at, state, finished_at }) => ({
          debate_reference: string(run_id), asked_at, state, finished_at })),
      },
      security: {
        mfa_factors: simple("mfa_factors"), passkeys: simple("passkey_credentials"),
        recovery_codes: raw.recovery_codes == null ? null : project(row(raw.recovery_codes), KEEP_COLUMNS.recovery_codes),
        sessions: simple("sessions"), social_identities: simple("social_identities"),
        email_changes: emailChanges, recovery_email_changes: recoveryEmailChanges, recovery_requests: simple("recovery_requests"),
        // 0200: whether emailed sign-in codes were switched off or on, and when (null: never changed, so on); and which steps signed
        // each session in, for the sessions made since that step (an older session has none).
        email_codes: simple("email_code_setting")[0] ?? null,
        sign_in_steps: simple("sign_in_steps"),
        // 0201: each passkey born new (added after a sign-in with an emailed code), and from when it was trusted.
        new_passkeys: simple("new_passkeys"),
        // 0208: each browser remembered for 30 days after a password and a second step, and its last use.
        remembered_devices: simple("remembered_devices"),
      },
      consents: { legal_acceptances: legalAcceptances, sensitive_data_consents: simple("sensitive_data_consents") },
      // Each dig under the debate it was dug from (./digs.ts), then the web sources as before.
      debates: { ...await arrangeDigs({ raw, ownerRef: claim.ownerRef, ...await collectDebates(raw, input.ownerView, claim.ownerRef), ownerView: input.ownerView, decrypt }),
        web_sources: await collectWebSources(raw, input.ownerView, decrypt) },
      billing: await collectBilling(raw.billing, decrypt),
      support: await collectSupport(raw, decrypt),
      activity: { events: rows(raw.audit_events).map((source) => ({ type: string(source.event_type), at: string(source.occurred_at) })) },
    });
  } catch (error) {
    if (error instanceof DataExportBuildError && error.code === "DATA_EXPORT_SOURCE_FAILED") throw error;
    throw new DataExportBuildError("DATA_EXPORT_DECRYPT_FAILED", error);
  }
}
