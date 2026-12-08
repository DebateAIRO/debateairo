export type ContentStatus = "READABLE" | "UNRECOVERABLE";
export type Row = Readonly<Record<string, unknown>>;
export type SynthesisCheckEntry = Readonly<{
  answer_version: number;
  verdict: "FLAGGED" | "CLEAR" | "NO_SYNTHESIS" | "UNAVAILABLE";
  categories: readonly ("TERRORISM" | "HATE_SPEECH" | "SUICIDE_OR_HARM_TO_OTHERS" | "WEAPONS_OR_DRUGS")[];
  checked_at: string;
}>;
export type PublicationReviewEntry = Readonly<{
  asked_at: string;
  outcome: "APPROVE" | "REFUSE" | null;
  decided_at: string | null;
  reason: string | null;
}>;

/** SPEC-v11 row C7 (V-42): origin/dev's core.run_role_rotation row of a C1 run, every column but run_id. */
export type RoleRotationRole = Readonly<{ provider_ref: string; model_id: string; maker: string }>;
export type RoleRotation = Readonly<{
  rule: string;
  writer: RoleRotationRole;
  checker: RoleRotationRole;
  storyteller: RoleRotationRole;
  story_checker: RoleRotationRole;
  eligible_model_ids: readonly string[];
  created_at: string;
}>;

export type DebateEntry = Readonly<{
  reference: string;
  content_status: ContentStatus;
  created_at: string;
  deleted_at: string | null;
  tier: unknown;
  depth: unknown;
  plan_tier: unknown;
  state: unknown;
  visibility_history: Readonly<{ state: string; at: string }>[];
  role_rotation: RoleRotation | null;
  /** V4 start step, Task 56h-port: present only on a run made to carry the person's report of a public debate (never a debate of theirs). */
  kind?: "PUBLIC_REPORT_RUN";
  question?: string;
  run?: unknown;
  run_answer?: unknown | null;
  answers?: Readonly<{
    answer_id: string;
    ledger_digest: unknown;
    story: unknown;
    disclosure: unknown;
    synthesis_checks?: readonly SynthesisCheckEntry[];
    publication_reviews?: readonly PublicationReviewEntry[];
    versions: Readonly<{
      version: number;
      answer: unknown;
      inspection: unknown;
      nodes: Readonly<Record<string, unknown>>;
    }>[];
  }>[];
}>;

/**
 * The Perplexity plan's web step (migration 0132), one debate's: its searches, the pages found (a page with no top_rank is
 * one of its path's other pages), the readers' lines, the checked short quotes and the pages added to "researched". The
 * sealed values (words, about, line, quote) are opened under the debate's key, null when the debate is UNRECOVERABLE or
 * the row keeps none; a page's text is never among them (README W1).
 */
export type WebSourceEntry = Readonly<{
  debate_reference: string;
  content_status: ContentStatus;
  searches: Readonly<Record<string, unknown> & { words: unknown }>[];
  pages: Readonly<Record<string, unknown> & { page_id: unknown; about: unknown }>[];
  readings: Readonly<Record<string, unknown> & { line: unknown }>[];
  quotes: Readonly<Record<string, unknown> & { quote: unknown }>[];
  added_to_researched: Row[];
}>;

export type SupportSessionEntry = Readonly<{
  reference: string;
  content_status: ContentStatus;
  [column: string]: unknown;
  messages: Row[];
}>;
export type SupportCaseEntry = Readonly<{
  reference: string;
  content_status: ContentStatus;
  [column: string]: unknown;
  events: Row[];
  messages: Row[];
}>;

export type ExportSnapshot = Readonly<{
  exportId: string;
  userId: string;
  locale: string;
  requestedAt: Date;
  generatedAt: Date;
  account: Readonly<{ account: Row; channels: Row[]; registration_region: Row | null; age_checks: Row[]; erasure_requests: Row[]; kept_questions: Row[];
    reading_level: Row | null; debate_visits: Row[]; dig_links: Row[]; investigations: Row[]; reserve_events: Row[]; question_readings: Row[]; before_start_readings: Row[]; reports_you_made: Row[];
    /** 0157: the statements of reasons, and 0156's earlier notices. */
    moderation_notices: Row[]; earlier_moderation_notices: Row[];
    /** V4 start step, Task 39e: the questions not started yet, each opened with its own key (saved questions spec 2026-11-04 §3.9). */
    questions_not_started: Row[];
    /** 0194: the public debates the person upvoted, each by its public reference, with when. */
    debates_you_upvoted: Row[];
    /** 0196: the later attempts of the person's own digs' last step: which dig and step, the number, who opened it as a word, and when and how it ended. */
    dig_attempts: Row[];
    /** 0198: each report the person asked to get by email: the debate, the version, when, and how it ended. */
    reports_by_email: Row[];
    /** 0241: the "Help us improve" choice, when it last changed, and whether it applies to a debate now (null only where the reader gave no row). */
    help_us_improve: Row | null;
    /** 0241: each Publish that waited for its checks: the debate, when it was pressed, how it stands or ended, and a refusal's codes. */
    publish_waits: Row[] }>;
  /**
   * 0200: `email_codes`, the emailed sign-in codes' switch as last set (null: never changed); `sign_in_steps`, what signed each
   * session in. 0201: `new_passkeys`, each passkey born new and from when it was trusted. 0208: `remembered_devices`, each
   * browser remembered after a password and a second step, its end and its last use.
   */
  security: Readonly<{ mfa_factors: Row[]; passkeys: Row[]; recovery_codes: Row | null; sessions: Row[]; social_identities: Row[]; email_changes: Row[]; recovery_email_changes: Row[]; recovery_requests: Row[]; email_codes: Row | null; sign_in_steps: Row[]; new_passkeys: Row[]; remembered_devices: Row[] }>;
  consents: Readonly<{ legal_acceptances: Row[]; sensitive_data_consents: Row[] }>;
  debates: Readonly<{ debates: DebateEntry[]; web_sources: WebSourceEntry[] }>;
  billing: Readonly<{ customers: Row[]; customer_xmoney: Row[]; customer_profile_events: Row[]; quotes: Row[]; subscription_events: Row[]; entitlement_events: Row[]; run_charge_scopes: Row[]; charges: Row[]; internal_grants: Row[]; withdrawal_owner_settlements: Row[]; charge_events: Row[]; quote_uses: Row[]; invoice_intents: Row[]; invoices: Row[]; location_evidence: Row[] }>;
  support: Readonly<{ sessions: SupportSessionEntry[]; cases: SupportCaseEntry[] }>;
  activity: Readonly<{ events: Readonly<{ type: string; at: string }>[] }>;
  recipient: string;
}>;
