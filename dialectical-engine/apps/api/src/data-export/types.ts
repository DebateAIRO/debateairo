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
  /** Present only on a dig: where it was dug from and what it did (./digs.ts). */
  dig?: DigFacts;
  /** Present only when the debate has digs of the person's own: each sits here, a dig of a dig under its dig. */
  digs?: DebateEntry[];
  /** Present only when there are some: the main answer's automatic new versions that digs caused on this debate. */
  main_answer_updates?: Row[];
  /** Present only when there are some: the debate's place, time and purpose lines as the ask kept them. */
  purpose_lines?: Row[];
  /** Present only when there are some: the times the debate paused for the month and why. */
  pauses?: Row[];
  /** Present only when there are some: the web search plan of each path that had no search. */
  web_plans?: Row[];
  /** Present only when there are some: the Free plan's own publication of this debate, how it went. */
  free_plan_publication?: Row[];
  /** Present only when there are some: the versions the site prepared without the details its check refused, each with the person's answers. */
  cleaned_versions?: Row[];
  /**
   * Present only when the records above (and `dig`'s) hold sealed text: READABLE when it was opened; UNRECOVERABLE when the
   * debate or dig was deleted or its key is gone; UNREADABLE when it should have opened and did not. The records stay listed;
   * only their `content` is null.
   */
  records_content_status?: ContentStatus | "UNREADABLE";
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
 * What a dig is and did. A debate is named by its reference, as debates.json names it; a public debate by its public
 * reference, never by its author's own debate. Null where the account's records do not say.
 */
export type DigFacts = Readonly<{
  /** The person's own debate (or dig) it was dug from; null when it was dug from a debate that is not theirs or no record says. */
  dug_from_reference: string | null;
  /** The public debate it was made on, when it was made on one (the person's own public debate included). */
  public_debate_reference: string | null;
  level: unknown;
  places: unknown;
  mode: unknown;
  dug_at: unknown;
  picked_on_path: unknown;
  picked_at: unknown;
  /** Each pick as it was sent: the person's own words or the AI suggestion, in `content`. */
  picks: Row[];
  /** The dig's own paths as its finished run gave them to the rewrite. */
  material_given: Row[];
  /** Each rewrite of the path it was dug from, newest attempt last. */
  path_rewrites: Row[];
  /** Each rewrite of a path higher up that this dig caused, and a public dig's change of its path. */
  path_updates: Row[];
  /** On a public debate: which path, when, and how the check ended (ALLOWED, REFUSED, UNAVAILABLE, or null while waiting). */
  public_contribution: Row | null;
  /** On a public debate: the dig's own paths as they were handed to the public page's update. */
  public_material_given: Row[];
  /** On a public debate: the main answer's new versions this dig wrote. */
  public_answer_updates: Row[];
  /**
   * Present only for a dig kept on the person's private copy of a public debate (0256): the copy (which public debate, the moment it rests
   * on, when it was made and deleted), the dig's place on it, what the dig wrote on the copy (its rows and the copy's main-answer versions,
   * each opened under the dig's own key) and its own paths as its run gave them, how each round of its work there ended (`ends`: outcome
   * and code) and its owner's re-opens (`reopens`).
   */
  private_copy?: Row;
  /** A dig kept as a stray of a public debate (0262): it could not join its copy; the public debate, why, and when. */
  private_copy_stray?: Row;
}>;

/** Digs made on someone else's public debate, one group per public debate. */
export type DigsOnPublicDebate = Readonly<{ public_debate_reference: string; digs: DebateEntry[] }>;

/** Digs whose own debate was deleted: that debate stays listed in `debates`, without content, under the same reference. */
export type DigsWhoseDebateIsGone = Readonly<{ debate_reference: string; deleted_at: string; digs: DebateEntry[] }>;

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
    publish_waits: Row[];
    /** 0257: each debate or dig the person asked to be emailed about once it has finished: which one, whether a dig, when, and how it ended. */
    emails_when_finished: Row[];
    /** 0261: each debate or dig our team ended because it could not continue: which one, when, by whom (a kind, never a person), and why. */
    debates_ended: Row[];
    /** 0295: each debate the person asked to delete: which one, when, how far it got and when it was finished. */
    delete_requests: Row[] }>;
  /**
   * 0200: `email_codes`, the emailed sign-in codes' switch as last set (null: never changed); `sign_in_steps`, what signed each
   * session in. 0201: `new_passkeys`, each passkey born new and from when it was trusted. 0208: `remembered_devices`, each
   * browser remembered after a password and a second step, its end and its last use.
   */
  security: Readonly<{ mfa_factors: Row[]; passkeys: Row[]; recovery_codes: Row | null; sessions: Row[]; social_identities: Row[]; email_changes: Row[]; recovery_email_changes: Row[]; recovery_requests: Row[]; email_codes: Row | null; sign_in_steps: Row[]; new_passkeys: Row[]; remembered_devices: Row[] }>;
  consents: Readonly<{ legal_acceptances: Row[]; sensitive_data_consents: Row[] }>;
  /**
   * `debates`: the person's own debates, each dig under the debate it was dug from. `digs_on_public_debates`,
   * `digs_whose_debate_is_gone` and `digs_on_debates_not_yours` (named by no reference, the debate being someone else's): the
   * digs that have no debate of the person's to sit under. `records_of_debates_not_listed`:
   * dig records whose debate is not among the listed ones (kept so nothing is left out). The public reports the person asked
   * for and wrote, codes only.
   */
  debates: Readonly<{ debates: DebateEntry[]; digs_on_public_debates: DigsOnPublicDebate[]; digs_whose_debate_is_gone: DigsWhoseDebateIsGone[];
    digs_on_debates_not_yours: DebateEntry[]; records_of_debates_not_listed: Row[]; public_report_requests: Row[]; public_reports_written: Row[]; web_sources: WebSourceEntry[] }>;
  billing: Readonly<{ customers: Row[]; customer_xmoney: Row[]; customer_profile_events: Row[]; quotes: Row[]; subscription_events: Row[]; entitlement_events: Row[]; run_charge_scopes: Row[]; charges: Row[]; internal_grants: Row[]; withdrawal_owner_settlements: Row[]; charge_events: Row[]; quote_uses: Row[]; invoice_intents: Row[]; invoices: Row[]; location_evidence: Row[] }>;
  /**
   * `sessions` and `cases`: the old support store's, empty since 0129. `help_chats`: the account's saved help chat conversations
   * (0252), each with its reference, language, times and turns (the person's text as saved, masked, and what the helper showed).
   */
  support: Readonly<{ sessions: SupportSessionEntry[]; cases: SupportCaseEntry[]; help_chats: Row[] }>;
  activity: Readonly<{ events: Readonly<{ type: string; at: string }>[] }>;
  recipient: string;
}>;
