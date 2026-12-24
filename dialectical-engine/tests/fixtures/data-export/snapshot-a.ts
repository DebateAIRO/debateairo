import type { ExportSnapshot, DebateEntry, DigFacts } from "../../../apps/api/src/data-export/types.js";

const uuid = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const story = (n: number) => ({ story: {
  short: { headline: `MARK-STORY-headline-${n}`, summary: `MARK-STORY-summary-${n}`,
    confidence: `MARK-STORY-confidence-${n}`, paths: [{ line: `MARK-STORY-paths.line-${n}` }],
    change: { text: `MARK-STORY-change.text-${n}` } },
  why: { reasons: [{ text: `MARK-STORY-why.reasons.text-${n}` }] },
  long: { sections: [{ title: `MARK-STORY-long.sections.title-${n}`,
    paragraphs: [{ text: `MARK-STORY-long.sections.paragraphs.text-${n}` }] }] },
  reviewer_note: { text: `MARK-STORY-reviewer_note.text-${n}` }
} });
const answer = (n: number, version: number) => ({
  nodes: [1, 2, 3].map((i) => ({ node_id: uuid(n * 100 + i), claim: `MARK-NODE${n}${String.fromCharCode(96 + i)}-v${version}` })),
  composed_text: [{ text: `MARK-ANSWER${n}-v${version}` }]
});
// SPEC-v11 row C7 (V-42): debate 1 rotated, debate 2 not (null), the unrecoverable debate 3 rotated (R25 keeps it).
export const rotationA = (t: string, created_at: string) => ({ rule: "LEAST_SHARE_SEEDED_TIE_V1",
  writer: { provider_ref: `p:${t}:w`, model_id: `${t}-writer-model`, maker: "Maker A" },
  checker: { provider_ref: `p:${t}:c`, model_id: `${t}-checker-model`, maker: "Maker B" },
  storyteller: { provider_ref: `p:${t}:s`, model_id: `${t}-storyteller-model`, maker: "Maker C" },
  story_checker: { provider_ref: `p:${t}:sc`, model_id: `${t}-story-checker-model`, maker: "Maker D" },
  eligible_model_ids: [`${t}-writer-model`, `${t}-checker-model`, `${t}-storyteller-model`, `${t}-story-checker-model`], created_at });
const readable = (n: number, created_at: string, verdict_state: string): DebateEntry => ({
  reference: uuid(n), content_status: "READABLE", created_at, deleted_at: null,
  tier: "STANDARD", depth: {}, plan_tier: "STANDARD", state: "COMPLETE",
  visibility_history: [{ state: n === 1 ? "PUBLISHED" : "PRIVATE", at: created_at }],
  role_rotation: n === 1 ? rotationA("MARK-ROT1", created_at) : null,
  question: `MARK-Q${n}`, run: { state: "COMPLETE", question_line: `MARK-Q${n}` },
  run_answer: { answer_id: uuid(n + 10), answer_version: 2, verdict_state, fixture_marker: `MARK-VERDICT${n}` },
  answers: [{ answer_id: uuid(n + 10), ledger_digest: {}, story: story(n), disclosure: {},
    versions: [1, 2].map((version) => ({ version, answer: answer(n, version), inspection: {},
      nodes: Object.fromEntries([1, 2, 3].map((i) => [uuid(n * 100 + i), { claim: `MARK-NODE${n}${String.fromCharCode(96 + i)}-v${version}` }])) })) }]
});

// A dig as the export lists it: its own question, no answer of its own here, and what the account's records say of it.
const digFacts = (n: number, extra: Partial<DigFacts> = {}): DigFacts => ({
  dug_from_reference: null, public_debate_reference: null, level: 1, places: [`path:MARK-PLACE${n}`], mode: "QUICK",
  dug_at: "2026-10-10T09:00:00.000Z", picked_on_path: `path:MARK-PLACE${n}`, picked_at: "2026-10-10T09:00:00.000Z",
  picks: [{ pick_no: 1, kind: "OWN", suggestion_id: null, place: `path:MARK-PLACE${n}`, author: "PERSON", content: { text: `MARK-PICK${n}` } }],
  material_given: [], path_rewrites: [], path_updates: [], public_contribution: null, public_material_given: [], public_answer_updates: [],
  ...extra
});
const dig = (n: number, created_at: string, facts: DigFacts, digs?: DebateEntry[]): DebateEntry => ({
  reference: uuid(n), content_status: "READABLE", created_at, deleted_at: null, tier: "STANDARD", depth: {}, plan_tier: "STANDARD",
  state: "COMPLETE", visibility_history: [{ state: "PRIVATE", at: created_at }], role_rotation: null,
  question: `MARK-DIG${n}`, run: { state: "COMPLETE", question_line: `MARK-DIG${n}` }, run_answer: null, answers: [],
  dig: facts, records_content_status: "READABLE", ...(digs === undefined ? {} : { digs })
});
const contribution = (outcome: string | null) => ({ public_debate_reference: uuid(50), position_ref: "path:MARK-PUBLIC-PATH",
  contributed_at: "2026-10-11T09:00:00.000Z", outcome, checked_at: outcome === null ? null : "2026-10-11T09:05:00.000Z" });

export const snapshotA: ExportSnapshot = {
  exportId: uuid(90), userId: uuid(91), locale: "en",
  requestedAt: new Date("2026-10-08T23:59:59.000Z"), generatedAt: new Date("2026-10-09T00:15:00.000Z"),
  account: { account: { pseudonym: "Ada", recovery_email: null, phone: null, phone_source: null,
      phone_verification_status: null, state: "active", created_at: "2024-01-02T00:00:00.000Z",
      adult_affirmed_at: "2024-01-02T00:00:00.000Z", email: "ada@example.test" },
    channels: [], registration_region: { country_code: "RO", us_state: null },
    age_checks: [], erasure_requests: [], kept_questions: [], reading_level: null, debate_visits: [], dig_links: [], investigations: [], reserve_events: [], question_readings: [], before_start_readings: [], reports_you_made: [], moderation_notices: [], earlier_moderation_notices: [],
    // V4 start step, Task 39e: the questions not started yet.
    questions_not_started: [],
    // 0194: the public debates the person upvoted.
    debates_you_upvoted: [],
    // 0196: the later attempts of the person's digs.
    dig_attempts: [],
    // 0198: the reports the person asked to get by email.
    reports_by_email: [],
    // 0241: the "Help us improve" setting as Settings shows it, and the Publish presses that waited for their checks.
    help_us_improve: { applies_to_a_debate_now: true, state: "off", turned_off_at: "2024-01-03T00:00:00.000Z", changed_at: "2024-01-03T00:00:00.000Z" },
    publish_waits: [], emails_when_finished: [], debates_ended: [], delete_requests: [] },
  security: { mfa_factors: [], passkeys: [], recovery_codes: { unused_count: 4, generated_at: "2024-01-02T00:00:00.000Z" },
    sessions: [], social_identities: [], email_changes: [], recovery_email_changes: [], recovery_requests: [], email_codes: null, sign_in_steps: [], new_passkeys: [], remembered_devices: [] },
  consents: { legal_acceptances: [], sensitive_data_consents: [] },
  // Debate 2 has a dig (MARK-DIG4) with a dig of its own (MARK-DIG5); MARK-DIG6 and MARK-DIG7 were made on someone else's
  // public debate (one passed the check, one did not); MARK-DIG8 was dug from debate 3, which is deleted.
  debates: { debates: [readable(1, "2026-10-08T09:00:00.000Z", "SUPPORTED"),
    { ...readable(2, "2026-10-09T09:00:00.000Z", "CONTESTED"), digs: [
      dig(4, "2026-10-10T09:00:00.000Z", digFacts(4, { dug_from_reference: uuid(2) }), [
        dig(5, "2026-10-10T10:00:00.000Z", digFacts(5, { dug_from_reference: uuid(4), level: 2 }))])] },
    { reference: uuid(3), content_status: "UNRECOVERABLE", created_at: "2025-01-01T00:00:00.000Z",
      deleted_at: "2026-01-01T00:00:00.000Z", tier: "STANDARD", depth: {}, plan_tier: "STANDARD",
      state: null, visibility_history: [{ state: "PRIVATE", at: "2025-01-01T00:00:00.000Z" }],
      role_rotation: rotationA("MARK-ROT3", "2025-01-01T00:00:00.000Z") }],
    digs_on_public_debates: [{ public_debate_reference: uuid(50), digs: [
      dig(6, "2026-10-11T09:00:00.000Z", digFacts(6, { public_debate_reference: uuid(50), public_contribution: contribution("ALLOWED") })),
      dig(7, "2026-10-12T09:00:00.000Z", digFacts(7, { public_debate_reference: uuid(50), public_contribution: contribution("REFUSED") }))] }],
    digs_whose_debate_is_gone: [{ debate_reference: uuid(3), deleted_at: "2026-01-01T00:00:00.000Z",
      digs: [{ ...dig(8, "2025-06-01T00:00:00.000Z", digFacts(8, { dug_from_reference: uuid(3) })), records_content_status: "UNRECOVERABLE" }] }],
    // MARK-DIG9 was dug from a debate that is not the person's, and no public debate names it.
    digs_on_debates_not_yours: [dig(9, "2026-10-13T09:00:00.000Z", digFacts(9))],
    records_of_debates_not_listed: [], public_report_requests: [], public_reports_written: [],
    web_sources: [] },
  billing: { customers: [], customer_xmoney: [], customer_profile_events: [], quotes: [], subscription_events: [],
    entitlement_events: [], run_charge_scopes: [], charges: [], internal_grants: [], withdrawal_owner_settlements: [],
    charge_events: [], quote_uses: [], invoice_intents: [], invoices: [], location_evidence: [] },
  support: { sessions: [], cases: [], help_chats: [] },
  activity: { events: [] },
  recipient: "ada@example.test"
};
