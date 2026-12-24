import { applyForward108, base108Lineage } from "./migration-forward108.js";
import { applyForward110 } from "./migration-forward110.js";
import { applyForwardStep, effectiveForwardVerifierSql, pendingForwardSteps, replayForwardChain, runOutsideTransactionStep } from "./migration-forward-chain.js";
import { withMigrationLockRetry, withMigrationStepTransaction } from "./migration-transaction.js";
import { assertDatabaseAheadAccepted, type MigrateOptions, type MigrateReport } from "./migration-ahead.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { assertAuth106Catalog, compatibilityPreconditionDigest, identifyLineage, lineageEvidence, loadMigrationPlan, sha256, splitLedger, transactionBodyPostconditionEvidence, transactionBodyPreconditionDigest } from "./migration-lineage.js";
import type { Pool, PoolClient } from "pg";
import pg from "pg";
import type {
  ContentCarrier,
  ContentCipher,
  CryptoEnvelope,
  PreparedRunContentCipher
} from "@debateai/crypto";
import { MODEL_STRENGTHS, TypedDomainError, parseReleaseKey, type ActivationState, type CompositionBudgetTier, type ModelStrength, type RiskTier, type TierSource } from "@debateai/kernel";

export * from "./publication-check.js";
export * from "./synthesis-check-erasure.js";
export { PostgresThreatReportRepository } from "./threat-reports.js";
// 0192: the sign-up country of the request's own account, which a signed-in person's prices start from.
export { PostgresRegistrationCountryReader } from "./registration-country.js";
// Row-level security S01 (PLAN §0.3): the request scope and the cross-account routing createPool applies.
export {
  ACCOUNT_CREDENTIAL_SETTING,
  crossAccount,
  crossAccountPool,
  outsideRequestScope,
  requestScopeActive,
  runInRequestScope,
  setCrossAccountTarget,
  setRequestCredential,
  type CrossAccountReader
} from "./account-context.js";
import {
  ACCOUNT_CREDENTIAL_SETTING,
  accountContextRoute,
  accountContextSource,
  crossAccount,
  onCrossAccountTarget,
  registerAccountContextPool,
  sameAccountContextSource,
  type AccountContextSource
} from "./account-context.js";
export { PostgresDataExportRepository, PostgresDataExportSource } from "./data-export.js";
// The Perplexity plan's stores (migrations 0132 and 0133, task W1-3): a debate's web evidence and the investigations.
export * from "./web-evidence.js";
export * from "./investigations.js";
// The new dig model and the month pause (migration 0134, dig-model revision task W2-8).
export * from "./dig-model.js";
// The paths a person chose at Start and the carry-on marks (migration 0159, V4 start step Task 20).
export * from "./start-paths.js";
// A path debate's results per path (migration 0160, V4 start step Task 21).
export * from "./path-results.js";
// Each path's step and points, the carry-on mark and a public debate's report counts (migration 0161, V4 start step Task 53a).
export * from "./path-progress.js";
export * from "./pool-budget.js";
export * from "./release-state.js";
// The Owner's AI cost page: the spend ledger added up by the two staff doors.
export * from "./ai-cost.js";
// The Owner's AI problems page: the problem sends of a span of days, read by the staff door of 0234.
export * from "./ai-problems.js";
// Reading the AIs' work (0235): the person's "Help us improve", the team's opening and its confirmation, and who may read.
export * from "./ai-work-reading.js";
// The help chat's saved conversations (0252), on the support login.
export * from "./help-chat.js";
// Reading the help chat's saved conversations on the Team page (0252): the list, an opening and its confirmation, and who may read.
export * from "./help-chat-reading.js";
// Publishing waits for its checks (0237): the press's wait, the owner's read and stop, and the sweep's tries and publish.
export * from "./publish-wait.js";
// Make public as a request the site keeps (0296): the press, the owner's read and stop, the sweep's tries and publish, and the alarm's count.
export * from "./publish-request.js";
// Late, not lost (0242): a story or a report whose writers all failed on our side, tried again, the team told, and "Try again".
export * from "./late-work.js";
// Failed debates and digs on the Team page, and Reopen (0257): the list, the press, the waiting press, the tick and the support email.
export * from "./failed-tasks.js";
// The Owner's re-open of a halted spending gate: the door that uses the key proof and writes the audit row (0209).
export * from "./gate-reopen.js";
// The key touch unlocks the team tools (0245): the member's note and read, and the audit row once the hour has started.
export * from "./tools-unlock.js";
// The door to a failed task's content (0258): what it holds, one opening and its confirmation.
export * from "./failed-task-door.js";
// Team alarms as rows (0258): the background writer each process installs, the 90 days' retirement and the Team page's read.
export * from "./team-alarm-rows.js";
export * from "./right-now-rows.js";
// Work that waits too long (0298): the look that raises the team's alarms, the one email to send, and the waiting line's own counts.
export * from "./work-alarm-rows.js";
export { recordRunSupersession, resolveRunRef } from "./run-supersession.js";
export { SPEND_WAIVER_REASONS, recordSpendWaiver, type SpendWaiverReason } from "./spend-waiver.js";
export {
  DATABASE_AHEAD_NOT_ACCEPTED,
  describeChain,
  describeForwardSteps,
  readPendingForwardSteps,
  verifyDatabaseAhead,
  type DatabaseAheadReport,
  type ForwardStepDeclaration,
  type MigrateOptions,
  type MigrateReport
} from "./migration-ahead.js";
import { SUPPORT_CONTROL_PLANE_POOL } from "./pool-budget.js";
export { abortablePrivateWork, queryPrivateStream } from "./private-stream.js";
import { abortablePrivateWork, cancelAndDestroyPrivateClient } from "./private-stream.js";

export {
  PostgresSessionRepository,
  type LoginChallengeRecord,
  type LoginIdentityRecord,
  type SessionAuthenticationRecord,
  type SessionListRecord
} from "./sessions.js";

export {
  PostgresEmailChangeRepository,
  type EmailChangeCancelOutcome,
  type EmailChangeConfirmOutcome,
  type EmailChangePendingRecord,
  type EmailChangeRequestOutcome,
  type EmailChangeResendOutcome,
  type EmailSettingsRecord
} from "./email-change.js";

export {
  PostgresLegacyRunClaimRepository,
  type LegacyRunClaimOutcome
} from "./legacy-claim.js";

// Engine money rule, Task M3 (spec 2026-09-26 §14.4.5): the owner-side,
// content-free disclosure row beside each served answer (migration 0076), and
// its owner and operator reads (Task M5).
export {
  FLOOR_BASIS_INCOMPLETE_SQL,
  SERVE_DISCLOSURE_BODY_STOPS,
  SERVE_DISCLOSURE_FALLBACK_REASONS,
  SERVE_DISCLOSURE_FLOOR_STATES,
  SERVE_DISCLOSURE_SERVE_STOPS,
  ServeDisclosureRepository,
  serveDisclosureFallbackReasonOf,
  type ServeDisclosureBodyStop,
  type ServeDisclosureFallbackReason,
  type ServeDisclosureFloorState,
  type ServeDisclosureModel,
  type ServeDisclosureRead,
  type ServeDisclosureRecord,
  type ServeDisclosureServeStop,
  type StoredServeDisclosure,
  type StoredServeFloor
} from "./serve-disclosure.js";

// Paid plans, Part 1b (spec 2026-09-29 §2.4.2-§2.4.3): who has which plan and
// which person a run counts against (migration 0084).
export {
  ENTITLEMENT_CAUSES,
  ENTITLEMENT_PLAN_IDS,
  EntitlementRepository,
  type Entitlement,
  type EntitlementAppend,
  type EntitlementCause,
  type EntitlementPlanId
} from "./billing-entitlement.js";

// Paid plans (spec 2026-09-29 §2.5.2): every billing.* statement except the entitlement (migrations 0085–0087).
export {
  BillingRepository,
  type BillingReadExecutor,
  type CardTokenInput,
  type CardTokenRevocationReason,
  type CardTokenRow,
  type ChargeEventInput,
  type ChargeEventKind,
  type ChargeEventRow,
  type ChargeKind,
  type ChargeRow,
  RETIRED_OUTBOX_KINDS,
  type DueRenewalCursor,
  type DueRenewalsOptions,
  type HostedPaymentInput,
  type HostedPaymentRow,
  type InvoiceIntentRow,
  type InvoiceIssuerName,
  type InvoiceKind,
  type InvoiceRow,
  type LocationEvidenceRow,
  type LocationVerdict,
  type NoticeOutcome,
  type NoticeQuarantineCursor,
  type NoticeQuarantineInput,
  type NoticeQuarantinePage,
  type NoticeQuarantineReason,
  type NoticeQuarantineRow,
  type OpenOwnerRefundRow,
  type OutboxClaimFence,
  type OutboxJob,
  type OutboxKind,
  type OutboxPayload,
  type PaymentEnvironmentName,
  type PaymentNoticeInput,
  type PaymentNoticeRow,
  type PaymentProviderName,
  type QuoteKind,
  type QuoteRow,
  type TaxSummaryRow,
  type ToolOrderRow
} from "./billing.js";

// Budget spec §2.9 (R-2): the one writer of core.run_cost_substitution (0083).
// B8 records the interim roster swap; B9c the runner's cheaper-model calls.
export {
  RUN_COST_SUBSTITUTION_REASONS,
  RunCostSubstitutionRepository,
  type RunCostSubstitution,
  type RunCostSubstitutionInput,
  type RunCostSubstitutionReason
} from "./run-cost-substitution.js";

// Budget spec 2026-09-28 §2.7 (migration 0083): the waiting line, read through
// core.run_waiting_v so no owner is stored beside a wait.
export {
  RunWaitRepository,
  type WaitReason,
  type WaitingRun,
  type WaitingRunCursor,
  type WaitingRunRef
} from "./run-wait.js";

export {
  assertSupportKeyCoverage,
  assertSupportDatabaseRole,
  assertSupportPrincipalRole,
  lockSupportOwners,
  lockSupportSessions,
  PostgresSupportKeyRotationRepository,
  PostgresSupportShredRepository,
  type CreateCaseMaterial,
  type CreateWrappedSessionKey,
  type SupportCaseRecord,
  type SupportCreateKeyFactories,
  type SupportMessageOutcome,
  type SupportMessageRead,
  type SupportMessageRole,
  type SupportMessageWrite,
  type SupportKeyReplacement,
  type SupportRepositoryRecord,
  type SupportRepositoryStatus,
  type SupportWrappedKeyRow,
  type SupportRelayReservationResult,
  type SupportShredCounts,
  type SupportShredResult
} from "./support.js";

export {
  assertPublicationCleanupDatabaseRole,
  assertPublicationDatabaseRoleSeparation,
  PostgresPublicationRepository,
  type PublicationTransitionInput,
  type PublishTransitionInput,
  type PublicSnapshotRecord
} from "./publication.js";

export {
  AccountErasureCoordinator,
  assertAccountErasureDatabaseRole,
  PostgresAccountErasureRepository,
  PostgresPrivateRunErasureRepository,
  PrivateRunErasureCoordinator,
  type AccountErasureNotificationClaim,
  type AccountErasurePreview,
  type AccountErasureStatus,
  type AccountErasureTransitionOutcome,
  type PrivateRunErasureOutcome,
  type RunKeyProvisionCleanup
} from "./account-erasure.js";

const { Pool: PgPool } = pg;
const writeTransaction = new AsyncLocalStorage<boolean>();
type ContentLeaseScopeState = Readonly<{
  pool: Pool;
  lease: RunContentLease;
}>;
type DebateAiDatabaseGlobals = typeof globalThis & {
  __debateaiRunContentLeaseScopeV1?: AsyncLocalStorage<ContentLeaseScopeState>;
  __debateaiRunContentLeaseLiveV1?: WeakMap<PoolClient, RunContentLease>;
  __debateaiRoutedLeasePoolsV1?: WeakSet<Pool>;
  __debateaiRunContentLeaseSourceV1?: WeakMap<RunContentLease, AccountContextSource>;
  __debateaiLateLeaseTurnsV1?: WeakMap<Pool, LateLeaseTurns>;
  __debateaiLateLeaseTurnHoldersV1?: AsyncLocalStorage<ReadonlyMap<Pool, LateLeaseTurnHeld>>;
};
type LateLeaseTurns = { active: number; readonly waiting: (() => void)[] };
/** One turn, as the work it was taken for sees it: held until the turn is given back. */
type LateLeaseTurnHeld = { held: boolean };
const databaseGlobals = globalThis as DebateAiDatabaseGlobals;
// Workspace packages can load distinct @debateai/db module instances under tsx.
// The lease scope must therefore be process-global or a nested read can acquire
// its own session lock and deadlock against the outer copy on another client.
const contentLeaseScope = databaseGlobals.__debateaiRunContentLeaseScopeV1
  ??= new AsyncLocalStorage<ContentLeaseScopeState>();
// NV-31: which client each live run content lease holds (keyed by client, compared by lease), process-global like
// the scope, so a lease taken by another module instance is still seen by the query router.
const liveRunContentLeases = databaseGlobals.__debateaiRunContentLeaseLiveV1
  ??= new WeakMap<PoolClient, RunContentLease>();
const routedLeasePools = databaseGlobals.__debateaiRoutedLeasePoolsV1 ??= new WeakSet<Pool>();
// NV-31 with row security: the account-context source (account-context.ts) of the checkout that gave each run content
// lease its client, process-global like the map above. The router compares it with each body statement's own source.
const runContentLeaseSources = databaseGlobals.__debateaiRunContentLeaseSourceV1
  ??= new WeakMap<RunContentLease, AccountContextSource>();
// The late-lease turns of each pool (`lateLeaseTurn`), process-global like the scope, so every module instance counts the same.
const lateLeaseTurns = databaseGlobals.__debateaiLateLeaseTurnsV1 ??= new WeakMap<Pool, LateLeaseTurns>();
// The late-lease turns the calling context was given, by pool (`onLateLeaseTurn`), process-global like the scope. Work a
// turn's work started and left running keeps this context after the turn is given back, so each turn says whether it is
// still held.
const lateLeaseTurnHolders = databaseGlobals.__debateaiLateLeaseTurnHoldersV1
  ??= new AsyncLocalStorage<ReadonlyMap<Pool, LateLeaseTurnHeld>>();
const ownerAskAdmissionScope = new AsyncLocalStorage<Readonly<{
  lease: OwnerAskAdmissionLease;
}>>();
const DATABASE_POOL_FAILED = "DATABASE_POOL_FAILED";
const wrappedPoolClients = new WeakSet<PoolClient>();
const contentCiphers = new WeakMap<Pool, ContentCipher>();

export const CONTENT_CIPHERTEXT_SENTINEL = "⟦DEBATEAI:CIPHERTEXT:V1⟧" as const;
export const CONTENT_JSON_SENTINEL = Object.freeze({ ciphertext: true, v: 1 }) as Readonly<{
  readonly ciphertext: true;
  readonly v: 1;
}>;
// Removing deterministic private plaintext locators requires decrypt-and-compare
// lookup. Keep that work bounded before a session advisory lease or external
// key load is attempted; callers query MAX+1 to distinguish saturation from an
// exact, complete candidate set without silently truncating it.
export const MAX_OWNER_PRIVATE_HISTORY_SCAN = 128 as const;

export function configureContentEncryption(pool: Pool, cipher: ContentCipher): void {
  if (contentCiphers.has(pool)) throw new TypeError("CONTENT_CIPHER_ALREADY_CONFIGURED");
  contentCiphers.set(pool, cipher);
}

export function contentCipherFor(pool: Pool): ContentCipher | undefined {
  return contentCiphers.get(pool);
}

const CONTENT_PROVISION_SIGNATURES = Object.freeze([
  "core.prepare_run_key_provision(uuid,uuid,uuid,uuid)",
  "core.lock_run_key_provision_for_commit(uuid,uuid,uuid,uuid)",
  "core.complete_run_key_provision(uuid,uuid,uuid,uuid)",
  "core.create_encrypted_run(jsonb,uuid,uuid,jsonb)",
  "core.claim_run_key_provision_cleanup(integer)",
  "core.complete_run_key_provision_cleanup(uuid,uuid)",
  // Side-by-side spec §4 (0123 §4, plan C11): a waiting owner's run re-admitted under the current release.
  "core.prepare_readmitted_run_key_provision(uuid,uuid)",
  // V4 start step (0163, plan 2026-11-03 Task 56a): a carry-on dig of a debate's chosen path, without a live sign-in.
  "core.prepare_carry_on_run_key_provision(uuid,uuid,text)"
] as const);
/** K02 (NV-08, 0178): provision capabilities in the erasure_reconcile schema, which the N-1 release (counting core only) does not attest. Resolved by OID, never by text, on the attested pool. */
const CONTENT_PROVISION_RECONCILE_SIGNATURES = Object.freeze([
  "erasure_reconcile.claim_run_key_provision_cleanup(integer)"
] as const);
const CONTENT_PROVISION_ATTESTED_FUNCTION_COUNT =
  CONTENT_PROVISION_SIGNATURES.length + CONTENT_PROVISION_RECONCILE_SIGNATURES.length;
const CONTENT_PROVISION_FORBIDDEN_ROLES = Object.freeze([
  "public",
  "debateai_runtime",
  "debateai_authorization_runtime",
  "debateai_erasure_runtime",
  "debateai_publication_cleanup",
  "debateai_replay"
] as const);

type ContentProvisionRoleWitness = Readonly<{
  sessionPrincipal: string;
  principal: string;
  superuser: boolean;
  createRole: boolean;
  createDatabase: boolean;
  replication: boolean;
  bypassRls: boolean;
  contentMember: boolean;
  crossedRole: boolean;
  dangerousBuiltinMember: boolean;
  ownsDatabaseOrSchema: boolean;
  anyTablePrivilege: boolean;
  exactFunctionCount: number;
  forbiddenFunctionPrivilege: boolean;
  forbiddenReconcilePrivilege: boolean;
  reconcileFunctionCount: number;
}>;

async function readContentProvisionRoleWitness(pool: Pool): Promise<ContentProvisionRoleWitness> {
  const result = await pool.query<{
    session_principal: string;
    principal: string;
    rolsuper: boolean;
    rolcreaterole: boolean;
    rolcreatedb: boolean;
    rolreplication: boolean;
    rolbypassrls: boolean;
    content_member: boolean;
    crossed_role: boolean;
    dangerous_builtin_member: boolean;
    owns_database_or_schema: boolean;
    any_table_privilege: boolean;
    exact_function_count: string;
    forbidden_function_privilege: boolean;
    forbidden_reconcile_privilege: boolean;
    reconcile_function_count: string;
  }>(`
    WITH reconcile AS (
      SELECT procedure.oid,namespace.nspname||'.'||procedure.proname||'('
        ||replace(pg_catalog.oidvectortypes(procedure.proargtypes),', ',',')||')' AS signature
      FROM pg_catalog.pg_proc AS procedure
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid=procedure.pronamespace
      WHERE namespace.nspname='erasure_reconcile'
    )
    SELECT session_user AS session_principal,current_user AS principal,
      role.rolsuper,role.rolcreaterole,role.rolcreatedb,role.rolreplication,
      role.rolbypassrls,
      pg_has_role(current_user,'debateai_content_provision','USAGE') AS content_member,
      (pg_has_role(current_user,'debateai_runtime','MEMBER')
        OR pg_has_role(current_user,'debateai_authorization_runtime','MEMBER')
        OR pg_has_role(current_user,'debateai_erasure_runtime','MEMBER')
        OR pg_has_role(current_user,'debateai_publication_cleanup','MEMBER')
        OR pg_has_role(current_user,'debateai_replay','MEMBER')) AS crossed_role,
      EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles AS elevated
        WHERE left(elevated.rolname,3)='pg_'
          AND (pg_has_role(current_user,elevated.oid,'MEMBER')
            OR pg_has_role(current_user,elevated.oid,'USAGE'))
      ) AS dangerous_builtin_member,
      (EXISTS (SELECT 1 FROM pg_catalog.pg_database AS database
          WHERE database.datname=current_database() AND database.datdba=role.oid)
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_namespace AS namespace
          WHERE namespace.nspname=ANY(ARRAY[
            'identity','core','ledger','serve','scorecard','register','memory','evidence','evaluator',
            'erasure_reconcile'
          ]) AND namespace.nspowner=role.oid)) AS owns_database_or_schema,
      EXISTS (
        SELECT 1 FROM pg_catalog.pg_class AS relation
        JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid=relation.relnamespace
        WHERE namespace.nspname=ANY(ARRAY[
          'identity','core','ledger','serve','scorecard','register','memory','evidence','evaluator',
          'erasure_reconcile'
        ]) AND relation.relkind IN ('r','p')
          AND has_table_privilege(current_user,relation.oid,
            'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
      ) AS any_table_privilege,
      (SELECT count(*)::text FROM pg_catalog.pg_proc AS procedure
        JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid=procedure.pronamespace
        WHERE namespace.nspname IN ('core','erasure_reconcile')
          AND has_function_privilege(current_user,procedure.oid,'EXECUTE')) AS exact_function_count,
      EXISTS (
        SELECT 1
        FROM unnest($1::text[]) AS forbidden_role(role_name)
        CROSS JOIN unnest($2::text[]) AS capability(signature)
        WHERE has_function_privilege(
          forbidden_role.role_name,capability.signature,'EXECUTE'
        )
      ) AS forbidden_function_privilege,
      EXISTS (
        SELECT 1 FROM unnest($1::text[]) AS forbidden_role(role_name)
        JOIN reconcile ON reconcile.signature=ANY($3::text[])
        WHERE has_function_privilege(forbidden_role.role_name,reconcile.oid,'EXECUTE')
      ) AS forbidden_reconcile_privilege,
      (SELECT count(*)::text FROM reconcile WHERE reconcile.signature=ANY($3::text[])
        AND has_function_privilege(current_user,reconcile.oid,'EXECUTE')) AS reconcile_function_count
    FROM pg_catalog.pg_roles AS role WHERE role.rolname=current_user
  `,[CONTENT_PROVISION_FORBIDDEN_ROLES,CONTENT_PROVISION_SIGNATURES,CONTENT_PROVISION_RECONCILE_SIGNATURES]);
  const row = result.rows[0];
  if (row === undefined) throw new TypeError("CONTENT_PROVISION_DATABASE_ROLE_ATTESTATION_FAILED");
  return Object.freeze({
    sessionPrincipal: row.session_principal,
    principal: row.principal,
    superuser: row.rolsuper,
    createRole: row.rolcreaterole,
    createDatabase: row.rolcreatedb,
    replication: row.rolreplication,
    bypassRls: row.rolbypassrls,
    contentMember: row.content_member,
    crossedRole: row.crossed_role,
    dangerousBuiltinMember: row.dangerous_builtin_member,
    ownsDatabaseOrSchema: row.owns_database_or_schema,
    anyTablePrivilege: row.any_table_privilege,
    exactFunctionCount: Number(row.exact_function_count),
    forbiddenFunctionPrivilege: row.forbidden_function_privilege,
    forbiddenReconcilePrivilege: row.forbidden_reconcile_privilege,
    reconcileFunctionCount: Number(row.reconcile_function_count)
  });
}

export async function assertContentProvisionDatabaseRole(
  runtimePool: Pool,
  provisionPool: Pool
): Promise<void> {
  const [runtimePrincipal,provision] = await Promise.all([
    runtimePool.query<{
      principal: string;
      provision_capabilities: boolean[];
      reconcile_schema_usage: boolean;
      reconcile_function_executable: boolean;
    }>(`
      SELECT current_user AS principal,
        ARRAY(
          SELECT has_function_privilege(current_user,capability.signature,'EXECUTE')
          FROM unnest($1::text[]) AS capability(signature)
        ) AS provision_capabilities,
        COALESCE(has_schema_privilege(current_user,to_regnamespace('erasure_reconcile'),'USAGE'),false)
          AS reconcile_schema_usage,
        EXISTS (
          SELECT 1 FROM pg_catalog.pg_proc AS procedure
          JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid=procedure.pronamespace
          WHERE namespace.nspname='erasure_reconcile'
            AND namespace.nspname||'.'||procedure.proname||'('
              ||replace(pg_catalog.oidvectortypes(procedure.proargtypes),', ',',')||')'=ANY($2::text[])
            AND has_function_privilege(current_user,procedure.oid,'EXECUTE')
        ) AS reconcile_function_executable
    `,[CONTENT_PROVISION_SIGNATURES,CONTENT_PROVISION_RECONCILE_SIGNATURES]),
    readContentProvisionRoleWitness(provisionPool)
  ]);
  const exactFunctions = await Promise.all(CONTENT_PROVISION_SIGNATURES.map(async (signature) =>
    (await provisionPool.query<{ allowed: boolean }>(
      "SELECT has_function_privilege(current_user,$1,'EXECUTE') AS allowed",
      [signature]
    )).rows[0]?.allowed === true
  ));
  if (runtimePrincipal.rows[0] === undefined
    || runtimePrincipal.rows[0].principal === provision.principal
    || runtimePrincipal.rows[0].provision_capabilities.length
      !== CONTENT_PROVISION_SIGNATURES.length
    || runtimePrincipal.rows[0].provision_capabilities.some((allowed) => allowed)
    || runtimePrincipal.rows[0].reconcile_schema_usage
    || runtimePrincipal.rows[0].reconcile_function_executable
    || provision.sessionPrincipal !== provision.principal
    || provision.superuser || provision.createRole || provision.createDatabase
    || provision.replication || provision.bypassRls
    || !provision.contentMember || provision.crossedRole || provision.dangerousBuiltinMember
    || provision.ownsDatabaseOrSchema || provision.anyTablePrivilege
    || provision.forbiddenFunctionPrivilege || provision.forbiddenReconcilePrivilege
    || provision.reconcileFunctionCount !== CONTENT_PROVISION_RECONCILE_SIGNATURES.length
    || provision.exactFunctionCount !== CONTENT_PROVISION_ATTESTED_FUNCTION_COUNT
    || exactFunctions.some((allowed) => !allowed)) {
    throw new TypeError("CONTENT_PROVISION_DATABASE_ROLE_MUST_BE_ISOLATED");
  }
}

export async function runUsesContentEncryption(
  pool: Pick<Pool, "query"> | PoolClient,
  runId: string
): Promise<boolean> {
  const result = await pool.query<{ enabled: boolean }>(
    "SELECT content_encryption_version=1 AS enabled FROM core.run WHERE run_id=$1",
    [runId]
  );
  return result.rows[0]?.enabled === true;
}

const CONTENT_LEASE_NAMESPACE = "debateai:run-content-lease:v1:" as const;

export interface RunContentLease {
  readonly runIds: readonly string[];
  readonly client: PoolClient;
  assertLive(): Promise<void>;
  invalidate(error: Error): void;
  release(): Promise<void>;
}

/**
 * Takes the run content lease in SHARED mode. The lease keeps account erasure - the only
 * exclusive holder (withErasureContentLeases in account-erasure.ts) - from shredding a run's
 * keys while anything still uses that run's content; it is not a mutex between users. When
 * users took it exclusively, the runner held a run's lease for the whole debate and every
 * reader of that run spun below until the debate ended (2026-09-13: a slow Premium debate
 * froze the debate page, its event stream and the home list for half an hour). Postgres
 * queues a new shared request behind a waiting exclusive one, so readers cannot starve an
 * erasure that is already waiting; the retry below is only ever contended by erasure.
 */
export async function acquireRunContentLease(
  pool: Pool,
  requestedRunIds: readonly string[],
  signal?: AbortSignal
): Promise<RunContentLease> {
  const runIds = Object.freeze([...new Set(requestedRunIds)].sort());
  if (runIds.length === 0) throw new TypeError("CONTENT_LEASE_RUN_REQUIRED");
  for (;;) {
    // Where pool.connect() below checks out, read in this same context (the router's comparison, NV-31).
    const source = accountContextSource(pool);
    const client = await abortablePrivateWork(() => pool.connect(), signal, late => late.release(true));
    const acquired: string[] = [];
    let released = false;
    let invalidated: Error | undefined;
    let previousLockTimeout: string | undefined;
    const abort = () => {
      invalidated ??= new Error("PRIVATE_STREAM_CLOSED");
      if (!released) {
        released = true;
        liveRunContentLeases.delete(client);
        void cancelAndDestroyPrivateClient(pool, client).catch(() => {});
      }
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    const unlock = async (): Promise<void> => {
      signal?.removeEventListener("abort", abort);
      if (released) return;
      released = true;
      liveRunContentLeases.delete(client);
      let failure: unknown = invalidated;
      for (const runId of [...acquired].reverse()) {
        try {
          // A shared hold is released only by the shared unlock; the exclusive one returns false.
          const result = await client.query<{ unlocked: boolean }>(
            "SELECT pg_advisory_unlock_shared(hashtextextended($1,0)) AS unlocked",
            [`${CONTENT_LEASE_NAMESPACE}${runId}`]
          );
          if (result.rows[0]?.unlocked !== true) {
            failure ??= new TypeError("CONTENT_LEASE_UNLOCK_FAILED");
          }
        } catch (error) {
          failure ??= error;
        }
      }
      if (failure === undefined && previousLockTimeout !== undefined) {
        try { await client.query("SELECT set_config('lock_timeout',$1,false)", [previousLockTimeout]); }
        catch (error) { failure = error; }
      }
      if (failure === undefined) client.release();
      else client.release(failure instanceof Error ? failure : new Error("CONTENT_LEASE_UNLOCK_FAILED"));
      if (failure !== undefined) throw failure;
    };
    try {
      if (signal !== undefined) {
        const prior = await abortablePrivateWork(() => client.query<{lock_timeout:string}>("SHOW lock_timeout"), signal);
        previousLockTimeout = prior.rows[0]?.lock_timeout ?? '0';
        await abortablePrivateWork(() => client.query("SET lock_timeout='700ms'"), signal);
      }
      let contended = false;
      for (const runId of runIds) {
        const result = await abortablePrivateWork(() => client.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_lock_shared(hashtextextended($1,0)) AS acquired",
          [`${CONTENT_LEASE_NAMESPACE}${runId}`]
        ), signal);
        if (result.rows[0]?.acquired !== true) {
          contended = true;
          break;
        }
        acquired.push(runId);
      }
      if (contended) {
        await unlock();
        await abortablePrivateWork(() => new Promise<void>((resolve) => setTimeout(resolve,10)), signal);
        continue;
      }
      const lease: RunContentLease = Object.freeze({
        runIds,
        client,
        invalidate: (error: Error) => {
          invalidated ??= error;
        },
        assertLive: async () => {
          // Once the lease is given back (released, or ended by its signal), its connection is no longer its own: it may be
          // back in the pool and serving someone else, who may even be waiting on the caller's own locks. Asked there, the
          // check would queue behind that caller and could wait for ever, so it fails at once instead.
          if (released) throw new Error("PRIVATE_STREAM_CLOSED");
          const result = await abortablePrivateWork(() => client.query<{ run_id: string; live: boolean }>(
            `SELECT run.run_id,
                    CASE WHEN run.content_encryption_version=1
                      THEN core.run_private_content_is_live(run.run_id)
                      ELSE true END AS live
             FROM core.run AS run
             WHERE run.run_id=ANY($1::uuid[])
             ORDER BY run.run_id`,
            [runIds]
          ), signal);
          if (result.rows.length !== runIds.length
            || result.rows.some((row) => row.live !== true)) {
            throw new TypedDomainError(
              "PRIVATE_CONTENT_ERASED",
              "Private content is no longer available"
            );
          }
        },
        release: unlock
      });
      runContentLeaseSources.set(lease, source);
      liveRunContentLeases.set(client, lease);
      return lease;
    } catch (error) {
      await unlock().catch(() => undefined);
      throw error;
    }
  }
}

/**
 * FIX-HS2-p1 sd-B1: true while the calling async context holds a run content lease (a pooled client). A caller
 * that is about to await an external service asserts it is false, so no pooled client waits on that service.
 */
export function isRunContentLeaseHeld(): boolean {
  return contentLeaseScope.getStore() !== undefined;
}

/** True from just before `lease` is handed to its holder until its release (or its signal) begins. */
function runContentLeaseHeld(lease: RunContentLease): boolean {
  return liveRunContentLeases.get(lease.client) === lease;
}

/**
 * The lease the calling context holds on `pool`, to borrow. A scope whose lease was given back holds none. Work its holder
 * started can outlive the lease: a copy of a debate that ended leaves the calls it had already sent, and their receipts are
 * written after it. Such late work, entering a lease of its own (`withRunContentLease`, `withOwnRunContentLease`), holds it
 * for the whole of its work, as a caller outside any lease does, but only on one of the pool's late-lease turns
 * (`lateLeaseTurn`). Prepared content (`prepareLeasedContentEncryptionForRuns`) borrows even a given-back lease and makes
 * each of its checks through `onBorrowedLease`.
 */
function heldContentLeaseScope(pool: Pool): ContentLeaseScopeState | undefined {
  const current = contentLeaseScope.getStore();
  return current?.pool === pool && runContentLeaseHeld(current.lease) ? current : undefined;
}

/** True when the calling context's lease on `pool` was given back: work its holder started, still running. */
function inGivenBackContentLeaseScope(pool: Pool): boolean {
  const current = contentLeaseScope.getStore();
  return current?.pool === pool && !runContentLeaseHeld(current.lease);
}

/**
 * How many late leases (taken because the context's lease was given back) may be open on one pool at once: an eighth of
 * the pool, at least one. A late writer holds its lease's connection and, while it writes, one more for its transaction:
 * two connections a turn, a quarter of the pool for all turns. A read of another run inside it (`withOwnRunContentLease`)
 * takes one more again, without a turn, so three connections a turn and three eighths of the pool at the very most. The
 * others wait for a turn holding no connection, and the rest of the pool stays free for everything else. A release that
 * retires ends all its copies at once, each with calls still out, and their receipts arrive together: without the turns
 * they could take every connection, each lease waiting for a transaction's connection that no one gives back.
 */
function lateLeaseTurnCount(pool: Pool): number {
  const max = (pool as unknown as { options?: { max?: number } }).options?.max;
  return Math.max(1, Math.floor((typeof max === "number" && max > 0 ? max : 10) / 8));
}

/**
 * How long late work waits for a turn: as long as the pool waits for a connection (the runner's five seconds), else five
 * seconds. Past it the work fails as it would have failed waiting for a connection.
 */
function lateLeaseTurnWaitMs(pool: Pool): number {
  const wait = (pool as unknown as { options?: { connectionTimeoutMillis?: number } }).options?.connectionTimeoutMillis;
  return typeof wait === "number" && wait > 0 ? wait : 5_000;
}

/** Late work that cannot have a turn of its lease: it waited past the bound, or it already holds one. */
const CONTENT_LEASE_TURN_UNAVAILABLE = "CONTENT_LEASE_TURN_UNAVAILABLE";

/**
 * Waits for one of `pool`'s late-lease turns, at most `lateLeaseTurnWaitMs`, and answers the function that gives it back
 * (once). Past the bound: CONTENT_LEASE_TURN_UNAVAILABLE, with one content-free line saying how many late writers were
 * waiting and for how long.
 */
async function lateLeaseTurn(pool: Pool): Promise<() => void> {
  let turns = lateLeaseTurns.get(pool);
  if (turns === undefined) {
    turns = { active: 0, waiting: [] };
    lateLeaseTurns.set(pool, turns);
  }
  const state = turns;
  if (state.active < lateLeaseTurnCount(pool)) state.active += 1;
  else {
    const waitMs = lateLeaseTurnWaitMs(pool);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const place = state.waiting.indexOf(granted);
        if (place !== -1) state.waiting.splice(place, 1);
        console.warn(JSON.stringify({ kind: "DEBATEAI_CONTENT_LEASE", event: "LATE_TURN_TIMED_OUT",
          waiting: state.waiting.length + 1, turns: lateLeaseTurnCount(pool), waitedMs: waitMs }));
        reject(new TypedDomainError(CONTENT_LEASE_TURN_UNAVAILABLE, "Late work waited too long for a turn of its lease"));
      }, waitMs);
      const granted = (): void => {
        clearTimeout(timer);
        resolve();
      };
      state.waiting.push(granted);
    });
  }
  let given = false;
  return () => {
    if (given) return;
    given = true;
    // Handed straight to the next in line, so the count of turns out stays the same.
    const next = state.waiting.shift();
    if (next !== undefined) next();
    else state.active -= 1;
  };
}

/**
 * Runs `work`; when `late` (the context's lease was given back), on one of `pool`'s late-lease turns, given back when the
 * work ends, however it ends. Late work:
 * - inside a write transaction fails at once (PRIVATE_STREAM_CLOSED): it would hold the transaction's connection while it
 *   waits for another;
 * - that already holds a turn of this pool fails at once (CONTENT_LEASE_TURN_UNAVAILABLE) instead of asking for a second
 *   one, so turns never wait on each other; work a turn's work left running, which asks after that turn was given back,
 *   holds none and waits for a turn of its own like any other late work;
 * - waits for its turn at most as long as the pool waits for a connection, then fails (CONTENT_LEASE_TURN_UNAVAILABLE). A
 *   receipt that fails so is one the gateway could not store, and is charged as unanswered.
 * Any other work runs at once, with no turn.
 */
async function onLateLeaseTurn<T>(pool: Pool, late: boolean, work: () => Promise<T>): Promise<T> {
  if (!late) return work();
  if (writeTransaction.getStore() === true) throw new Error("PRIVATE_STREAM_CLOSED");
  const holding = lateLeaseTurnHolders.getStore();
  if (holding?.get(pool)?.held === true) {
    throw new TypedDomainError(CONTENT_LEASE_TURN_UNAVAILABLE, "Late work that holds a turn of its lease never waits for another");
  }
  const giveTurnBack = await lateLeaseTurn(pool);
  const turn: LateLeaseTurnHeld = { held: true };
  try {
    return await lateLeaseTurnHolders.run(new Map([...(holding ?? []), [pool, turn]]), work);
  } finally {
    turn.held = false;
    giveTurnBack();
  }
}

/**
 * Runs `use` on a lease this context borrowed: on that lease while it is held. A lease can be given back while its borrower
 * is still working (work a copy of a debate started, finishing after the copy ended), and its connection is then never
 * used again (see `assertLive`), since it may already serve someone else. Then:
 * - a lease this context holds now that covers the same runs (late work's own) serves instead;
 * - inside a write transaction the borrower fails at once, so the transaction rolls back and lets its locks go;
 * - otherwise `use` runs on a short lease of the same runs of its own, on a late-lease turn.
 * A check made on such a short lease says the runs were live at that moment and no more: no lease holds them for the rest
 * of the borrower's work, so an erasure may come between that check and the borrower's next write. Work that enters
 * `withRunContentLease` after the lease was given back has no such gap: it holds a lease of its own for all of that work.
 */
async function onBorrowedLease<T>(
  pool: Pool,
  lease: RunContentLease,
  use: (held: RunContentLease) => Promise<T>
): Promise<T> {
  if (runContentLeaseHeld(lease)) return use(lease);
  const held = heldContentLeaseScope(pool);
  if (held !== undefined && lease.runIds.every((runId) => held.lease.runIds.includes(runId))) return use(held.lease);
  return onLateLeaseTurn(pool, true, () => contentLeaseScope.exit(() => withRunContentLease(pool, lease.runIds, use)));
}

export async function withRunContentLease<T>(
  pool: Pool,
  runIds: readonly string[],
  use: (lease: RunContentLease) => Promise<T>
): Promise<T> {
  const current = heldContentLeaseScope(pool);
  const requested = [...new Set(runIds)].sort();
  if (current !== undefined) {
    if (!requested.every((runId) => current.lease.runIds.includes(runId))) {
      throw new TypedDomainError(
        "CONTENT_LEASE_SCOPE_EXPANSION_FORBIDDEN",
        "A nested private-content lease cannot expand its run scope"
      );
    }
    await current.lease.assertLive();
    const value = await use(current.lease);
    await onBorrowedLease(pool, current.lease, (held) => held.assertLive());
    return value;
  }
  return onLateLeaseTurn(pool, inGivenBackContentLeaseScope(pool), async () => {
    const lease = await acquireRunContentLease(pool, runIds);
    try {
      await lease.assertLive();
      const value = await contentLeaseScope.run(
        Object.freeze({ pool, lease }),
        () => use(lease)
      );
      await lease.assertLive();
      return value;
    } finally {
      await lease.release();
    }
  });
}

/** V4 start step, Task 55d: how long a read of another run waits for that run's own lease (`withOwnRunContentLease`). */
const OWN_RUN_CONTENT_LEASE_WAIT_MS = 2_000;

/**
 * V4 start step, Task 55d: `use` reads `runId`'s content under a lease that covers it, never by widening another. A lease this
 * context already holds that covers `runId` (on the same pool) is borrowed, as withRunContentLease borrows it. Otherwise `use` runs
 * OUTSIDE the held lease's scope, under a short lease of `runId` alone on a client of its own: the held lease keeps its runs, and
 * nothing of `runId` is read under it. How a debate that holds its own lease reads ANOTHER debate (a dig's investigation: what it
 * already looked into, the pages it already read), one short lease each.
 * The wait for that lease is bounded (OWN_RUN_CONTENT_LEASE_WAIT_MS): the only exclusive holder is an erasure, which may hold `runId`
 * while it waits on the held lease, so waiting for ever here would wait on ourselves. Past the bound this throws, and the caller leaves
 * that run out.
 */
export async function withOwnRunContentLease<T>(
  pool: Pool,
  runId: string,
  use: (lease: RunContentLease) => Promise<T>
): Promise<T> {
  const current = heldContentLeaseScope(pool);
  if (current !== undefined && current.lease.runIds.includes(runId)) {
    return withRunContentLease(pool, [runId], use);
  }
  // A late reader (its context's lease was given back) takes this lease on a late-lease turn.
  return onLateLeaseTurn(pool, inGivenBackContentLeaseScope(pool), () => contentLeaseScope.exit(async () => {
    const waited = new AbortController();
    const timer = setTimeout(() => { waited.abort(); }, OWN_RUN_CONTENT_LEASE_WAIT_MS);
    let lease: RunContentLease;
    try {
      lease = await acquireRunContentLease(pool, [runId], waited.signal);
    } finally {
      clearTimeout(timer);
    }
    try {
      await lease.assertLive();
      const value = await contentLeaseScope.run(
        Object.freeze({ pool, lease }),
        () => use(lease)
      );
      await lease.assertLive();
      return value;
    } finally {
      await lease.release();
    }
  }));
}

/**
 * Security fixes run 3 (K10, NV-31): a lease body's queries run on the lease's own client. On a routed pool, a
 * `pool.query` made inside a live run content lease scope or a live publication lease scope runs on that lease's
 * client while its source is the lease's (below), instead of asking for a second connection while the first is held
 * (hold-and-wait, budget audit 2026-10-10 items 2-4). A lease is live from just before it is returned until its release begins, and
 * only the lease the calling context holds counts, never a later lease on the same client. `pool.connect()` is never
 * routed (a transaction keeps its own client). A bare lease (prepareLeasedContentEncryptionForRuns outside a scope)
 * routes only its own key loads; its holder's later `pool.query` calls are outside every scope and go to the pool. A
 * routed statement skips the pool's latched-failure refusal and busy line, since it runs on a client already held.
 * Opt-in per pool: the API's runtime and publication-cleanup pools (apps/api/src/main.ts); the runner's is not
 * routed. Never route a pool whose statements try-lock the lease namespaces, such as the erasure pool: 0123's core
 * erasure prepare try-locks a run's lease key, and a session never conflicts with its own advisory locks, so on a
 * lease's session that try-lock would succeed where it must answer CONTENDED.
 * Row-level security (merge of security fixes run 3 with origin/dev): a lease's client runs as the login, and under the
 * account context, of the checkout that gave it (createPool's account-context routing). A body statement goes to it
 * only while that statement's own source (accountContextSource) is the lease's: a `crossAccount(...)` frame entered in
 * the body of a lease a request took goes to the pool's target as the routing says, and a statement on this pool whose
 * route is the target rides a lease held on that target (the public read's shared lease, X10). A statement whose
 * source is not the lease's runs where the routing sends it; on the API that is the other login's pool (a request's
 * lease and its frames' target), so the lease's own pool is never asked for a second connection by it.
 */
export function routeLeaseBodyQueries(pool: Pool): void {
  if (routedLeasePools.has(pool)) throw new TypeError("LEASE_BODY_QUERIES_ALREADY_ROUTED");
  routedLeasePools.add(pool);
  const mutablePool = pool as unknown as { query: UntypedMethod };
  const query = mutablePool.query.bind(pool);
  mutablePool.query = (...args: unknown[]): unknown => {
    const source = accountContextSource(pool);
    const scope = contentLeaseScope.getStore();
    const client = scope !== undefined && liveRunContentLeases.get(scope.lease.client) === scope.lease
      && sameAccountContextSource(runContentLeaseSources.get(scope.lease), source)
      ? scope.lease.client : publicationLeaseClientFor(source);
    return client === undefined ? query(...args) : (client as unknown as { query: UntypedMethod }).query(...args);
  };
}

import { publicationLeaseClientFor } from "./publication-lease.js";
export {
  acquirePublicationContentLease,
  withPublicationContentLease,
  type PublicationContentLease
} from "./publication-lease.js";

export interface LeasedPreparedRunContentCipher {
  readonly prepared: PreparedRunContentCipher | null;
  readonly lease: RunContentLease;
  assertLive(): Promise<void>;
  close(): Promise<void>;
}

export async function prepareLeasedContentEncryptionForRuns(
  pool: Pool,
  requestedRunIds: readonly string[],
  signal?: AbortSignal
): Promise<ReadonlyMap<string, LeasedPreparedRunContentCipher>> {
  const requested = [...new Set(requestedRunIds)].sort();
  // The lease the context holds on this pool is borrowed, and so is one it held and gave back. What this returns is used
  // until its holder closes it, maybe long after, so for late work it keeps no connection of its own: every check and read
  // on a lease given back goes through `onBorrowedLease` (a short lease on a late-lease turn, or, inside a write
  // transaction, a failure at once).
  const current = contentLeaseScope.getStore();
  if (current?.pool === pool
    && !requested.every((runId) => current.lease.runIds.includes(runId))) {
    throw new TypedDomainError(
      "CONTENT_LEASE_SCOPE_EXPANSION_FORBIDDEN",
      "A nested private-content lease cannot expand its run scope"
    );
  }
  const borrowed = current?.pool === pool;
  const lease = borrowed ? current.lease : await acquireRunContentLease(pool, requested, signal);
  const onLease = <T>(use: (held: RunContentLease) => Promise<T>): Promise<T> =>
    borrowed ? onBorrowedLease(pool, lease, use) : use(lease);
  const assertLive = (): Promise<void> => onLease((held) => held.assertLive());
  const preparedByRun = new Map<string, PreparedRunContentCipher | null>();
  try {
    await assertLive();
    const cipher = contentCipherFor(pool);
    for (const runId of requested) {
      const enabled = await abortablePrivateWork(() => onLease((held) => runUsesContentEncryption(held.client, runId)), signal);
      if (!enabled) {
        preparedByRun.set(runId, null);
        continue;
      }
      if (cipher === undefined) {
        throw new TypedDomainError(
          "CONTENT_CIPHER_UNAVAILABLE",
          "Encrypted content cannot be read without the external key store"
        );
      }
      // NV-31: a bare lease's key load runs in that lease's scope, so a routed pool runs the resolver on its client.
      preparedByRun.set(runId, await abortablePrivateWork(() => borrowed
        ? cipher.prepareRun(runId)
        : contentLeaseScope.run(Object.freeze({ pool, lease }), () => cipher.prepareRun(runId)), signal, late => late.close()));
    }
    await assertLive();
    let closed = false;
    const closeAll = async (): Promise<void> => {
      if (closed) return;
      closed = true;
      for (const prepared of preparedByRun.values()) prepared?.close();
      if (!borrowed) await lease.release();
    };
    const result = new Map<string, LeasedPreparedRunContentCipher>();
    for (const runId of requested) {
      result.set(runId, Object.freeze({
        prepared: preparedByRun.get(runId) ?? null,
        lease,
        assertLive,
        close: closeAll
      }));
    }
    return result;
  } catch (error) {
    for (const prepared of preparedByRun.values()) prepared?.close();
    if (!borrowed) await lease.release().catch(() => undefined);
    throw error;
  }
}

export async function prepareLeasedContentEncryptionForRun(
  pool: Pool,
  runId: string,
  signal?: AbortSignal
): Promise<LeasedPreparedRunContentCipher> {
  const leased = await prepareLeasedContentEncryptionForRuns(pool, [runId], signal);
  return leased.get(runId)!;
}

export async function encryptContentForRun(
  pool: Pool,
  runId: string,
  carrier: ContentCarrier,
  primaryKey: string,
  value: unknown
): Promise<CryptoEnvelope | null> {
  if (contentCipherFor(pool) === undefined) return null;
  const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
  try {
    const encrypted = leased.prepared?.encrypt(carrier, primaryKey, value) ?? null;
    await leased.assertLive();
    return encrypted;
  } finally {
    await leased.close();
  }
}

export async function assertPrivateContentLive(
  pool: Pick<Pool, "query"> | PoolClient,
  runId: string
): Promise<void> {
  const result = await pool.query<{ live: boolean }>(
    "SELECT core.run_private_content_is_live($1) AS live",
    [runId]
  );
  if (result.rows[0]?.live !== true) {
    throw new TypedDomainError("PRIVATE_CONTENT_ERASED", "Private content is no longer available");
  }
}

/**
 * Whether a debate or a dig still has its private content, asked before its text is sent to an AI: false once its person deleted it, the
 * end-of-debate check removed it or its account is not active any more. A debate from before encryption has nothing that could be destroyed.
 */
export async function privateContentStays(pool: Pick<Pool, "query">, runId: string): Promise<boolean> {
  const result = await pool.query<{ stays: boolean }>(
    `SELECT core.run_private_content_is_live($1)
       OR EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = $1 AND run.content_encryption_version IS DISTINCT FROM 1) AS stays`,
    [runId]
  );
  return result.rows[0]?.stays === true;
}

export function encryptLeasedContentForRun(
  leased: LeasedPreparedRunContentCipher,
  carrier: ContentCarrier,
  primaryKey: string,
  value: unknown
): CryptoEnvelope | null {
  const prepared = leased.prepared;
  if (prepared === null) return null;
  return prepared.encrypt(carrier, primaryKey, value);
}

export type AttestedContentEnvelope = Readonly<{
  envelope: CryptoEnvelope;
  attestation: Buffer;
}>;

export function encryptAttestedLeasedContentForRun(
  leased: LeasedPreparedRunContentCipher,
  carrier: ContentCarrier,
  primaryKey: string,
  value: unknown
): AttestedContentEnvelope | null {
  const prepared = leased.prepared;
  if (prepared === null) return null;
  const envelope = prepared.encrypt(carrier, primaryKey, value);
  return Object.freeze({
    envelope,
    attestation: prepared.attestEnvelope(carrier,primaryKey,"content_ciphertext",envelope)
  });
}

export async function encryptAttestedContentForRun(
  pool: Pool,
  runId: string,
  carrier: ContentCarrier,
  primaryKey: string,
  value: unknown
): Promise<AttestedContentEnvelope | null> {
  if (contentCipherFor(pool) === undefined) return null;
  const leased = await prepareLeasedContentEncryptionForRun(pool,runId);
  try {
    const encrypted = encryptAttestedLeasedContentForRun(
      leased,carrier,primaryKey,value
    );
    await leased.assertLive();
    return encrypted;
  } finally {
    await leased.close();
  }
}

export function decryptLeasedContentForRun<T>(
  leased: LeasedPreparedRunContentCipher,
  carrier: ContentCarrier,
  primaryKey: string,
  envelope: CryptoEnvelope | null,
  legacyValue: T
): T {
  if (envelope === null) return legacyValue;
  const prepared = leased.prepared;
  if (prepared === null) {
    throw new TypedDomainError(
      "CONTENT_CIPHER_UNAVAILABLE",
      "Encrypted content cannot be read without the external key store"
    );
  }
  return prepared.decrypt<T>(carrier, primaryKey, envelope);
}

export function assertContentCipherAvailable(pool: Pool): ContentCipher {
  const cipher = contentCipherFor(pool);
  if (cipher === undefined) {
    throw new TypedDomainError("CONTENT_CIPHER_UNAVAILABLE", "Encrypted content cannot be written without the external key store");
  }
  return cipher;
}

export async function decryptContentForRun<T>(
  pool: Pool,
  runId: string,
  carrier: ContentCarrier,
  primaryKey: string,
  envelope: CryptoEnvelope | null,
  legacyValue: T
): Promise<T> {
  if (envelope === null) return legacyValue;
  const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
  try {
    if (leased.prepared === null) {
      throw new TypedDomainError(
        "CONTENT_CIPHER_UNAVAILABLE",
        "Encrypted content cannot be read without the external key store"
      );
    }
    const value = leased.prepared.decrypt<T>(carrier, primaryKey, envelope);
    await leased.assertLive();
    return value;
  } finally {
    await leased.close();
  }
}

async function contentEncryptionSchemaIsApplied(pool: Pool): Promise<boolean> {
  const result = await pool.query<{ applied: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='core' AND table_name='run'
         AND column_name='content_encryption_version'
     ) AS applied`
  );
  return result.rows[0]?.applied === true;
}

async function planTierColumnIsApplied(
  executor: Pick<Pool, "query"> | PoolClient
): Promise<boolean> {
  const result = await executor.query<{ applied: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='core' AND table_name='run'
         AND column_name='plan_tier'
     ) AS applied`
  );
  return result.rows[0]?.applied === true;
}

async function argumentLanguageColumnsAreApplied(
  executor: Pick<Pool, "query"> | PoolClient
): Promise<boolean> {
  const result = await executor.query<{ applied: boolean }>(
    `SELECT count(*)=2 AS applied
     FROM information_schema.columns
     WHERE table_schema='core' AND table_name='run'
       AND column_name IN ('argument_language_tag','argument_language_name')`
  );
  return result.rows[0]?.applied === true;
}

/**
 * Budget spec §2.7 (migration 0083). Written against information_schema.columns
 * on purpose: the projection's unit stubs answer every such probe "not applied".
 */
async function runWaitingLineIsApplied(
  executor: Pick<Pool, "query"> | PoolClient
): Promise<boolean> {
  const result = await executor.query<{ applied: boolean }>(
    `SELECT count(*)=2 AS applied
     FROM information_schema.columns
     WHERE table_schema='core' AND table_name IN ('run_wait','run_wait_start')
       AND column_name='run_id'`
  );
  return result.rows[0]?.applied === true;
}
type UntypedMethod = (...args: unknown[]) => unknown;

/**
 * Connection budget (2026-10-10, src/pool-budget.ts): a pool that could not
 * hand out a connection in time, or a server that is full, is BUSY — the same
 * call a moment later can succeed. pg-pool's own words for its two waits
 * (pg-pool index.js "timeout exceeded when trying to connect" for the queue,
 * "Connection terminated due to connection timeout" for a slow connect) and
 * Postgres's too_many_connections. Marked by origin in a WeakSet, never by
 * message, so a failure merely quoting those words is not busy.
 */
const busyPoolFailures = new WeakSet<TypedDomainError>();
type BusyReason = "WAIT_TIMEOUT" | "CONNECT_TIMEOUT" | "SERVER_FULL";

function busyReason(error: unknown): BusyReason | undefined {
  if (!(error instanceof Error) || error instanceof TypedDomainError) return undefined;
  if (error.message === "timeout exceeded when trying to connect") return "WAIT_TIMEOUT";
  if (error.message === "Connection terminated due to connection timeout") return "CONNECT_TIMEOUT";
  return (error as Error & Readonly<{ code?: unknown }>).code === "53300" ? "SERVER_FULL" : undefined;
}

/** True when this failure, or one it wraps as `cause`, is a busy pool or a full server. */
export function isDatabasePoolBusy(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth += 1) {
    if (current instanceof TypedDomainError && busyPoolFailures.has(current)) return true;
    current = current.cause;
  }
  return false;
}

/** A code-shaped refusal message (`CODE` or `CODE:detail`, the house TypeError form); prose is never a code. */
const SETTINGS_REFUSAL_CODE = /^[A-Z][A-Z0-9_]{2,}(?::[A-Za-z0-9_.:/-]+)?$/u;

/**
 * Ruling R31 (side-by-side spec §13): true when this failure, or one it wraps as `cause`, is the database's, not a
 * settings version's: the house pool's own typed failure (createPool: a lost or refused connection, a server restart,
 * a busy pool or a full server all become TypedDomainError DATABASE_POOL_FAILED), busy or not. Statement timeouts and
 * serialization failures reach callers as the driver's raw errors, which are untyped already.
 */
export function isDatabaseFailure(error: unknown): boolean {
  if (isDatabasePoolBusy(error)) return true;
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth += 1) {
    if (current instanceof TypedDomainError && current.code === DATABASE_POOL_FAILED) return true;
    current = current.cause;
  }
  return false;
}

/**
 * Ruling R31 (side-by-side spec §13): the code of a REAL settings refusal, the one rule both settings caches keep a
 * version's refusal by (the runner's, apps/runner/src/run-settings.ts; the API's, apps/api/src/admission-settings.ts):
 * a TypedDomainError's code, or an Error whose whole message is a code (the house form the register readers refuse
 * with, e.g. CALL_CONCURRENCY_POLICY_INVALID). The database's own failures (`isDatabaseFailure`) and anything else (a
 * driver error, a runtime TypeError in prose) are null: untyped, so a cache keeps nothing and the next ask loads again.
 */
export function settingsRefusalCode(error: unknown): string | null {
  if (isDatabaseFailure(error)) return null;
  if (error instanceof TypedDomainError) return error.code;
  return error instanceof Error && SETTINGS_REFUSAL_CODE.test(error.message) ? error.message : null;
}

function typedPoolFailure(error: unknown): TypedDomainError {
  if (error instanceof TypedDomainError && error.code === DATABASE_POOL_FAILED) return error;
  const detail = error instanceof Error ? error.message : String(error);
  const failure = new TypedDomainError(DATABASE_POOL_FAILED, `PostgreSQL pool operation failed: ${detail}`);
  if (busyReason(error) !== undefined) busyPoolFailures.add(failure);
  return failure;
}

const BUSY_LOG_INTERVAL_MS = 10_000;

/**
 * One journal line per pool per 10 s when it runs dry, with how many callers
 * were turned away since the last line — the operator's signal (and the alert's)
 * that a pool is too small or the server is full, without a line per request.
 */
function busyReporter(pool: Pool, name: string): (error: unknown) => void {
  let lastLoggedAt = Number.NEGATIVE_INFINITY;
  let turnedAway = 0;
  return (error) => {
    const reason = busyReason(error);
    if (reason === undefined) return;
    turnedAway += 1;
    const now = performance.now();
    if (now - lastLoggedAt < BUSY_LOG_INTERVAL_MS) return;
    lastLoggedAt = now;
    const options = pool.options as Readonly<{ max?: number }>;
    console.error(`[DATABASE_POOL_BUSY] pool=${name} reason=${reason} max=${String(options.max ?? 10)}`
      + ` open=${String(pool.totalCount)} waiting=${String(pool.waitingCount)} turned_away=${String(turnedAway)}`);
    turnedAway = 0;
  };
}

function typedQueryFailure(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return error;
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  const message = error instanceof Error ? error.message : "";
  const connectionFailure = code.startsWith("08")
    || ["57P01", "57P02", "57P03", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT"].includes(code)
    || /connection (?:terminated|reset)|server closed the connection|terminating connection due to administrator command/i.test(message);
  return connectionFailure ? typedPoolFailure(error) : error;
}

function rejectKnownFailure(args: readonly unknown[], failure: TypedDomainError): unknown {
  const callback = args.at(-1);
  if (typeof callback === "function") {
    queueMicrotask(() => callback(failure));
    return undefined;
  }
  return Promise.reject(failure);
}

function wrapClientQueries(client: PoolClient): PoolClient {
  if (wrappedPoolClients.has(client)) return client;
  const mutableClient = client as unknown as { query: UntypedMethod };
  // Row-level security S01 (PLAN §0.3, D55): the client's own `query` is looked up at each call, not bound at its
  // first checkout, so a method installed on pg.Client.prototype later (the R21 test guard) reaches a client checked
  // out before it. An own `query` the client already carried is kept, as before. No product code patches pg.
  const ownQuery = Object.prototype.hasOwnProperty.call(client, "query") ? mutableClient.query : undefined;
  const query = (...args: unknown[]): unknown =>
    (ownQuery ?? (Reflect.get(Object.getPrototypeOf(client) as object, "query", client) as UntypedMethod))
      .apply(client, args);
  mutableClient.query = (...args: unknown[]): unknown => {
    const callback = args.at(-1);
    if (typeof callback === "function") {
      const wrappedArgs = [...args];
      wrappedArgs[wrappedArgs.length - 1] = (error: unknown, ...values: unknown[]) => {
        callback(error === undefined || error === null ? error : typedQueryFailure(error), ...values);
      };
      return query(...wrappedArgs);
    }
    try {
      const result = query(...args);
      return result instanceof Promise
        ? result.catch((error: unknown) => Promise.reject(typedQueryFailure(error)))
        : result;
    } catch (error) {
      throw typedQueryFailure(error);
    }
  };
  wrappedPoolClients.add(client);
  return client;
}

const ACCOUNT_CONTEXT_RELEASE_IN_TRANSACTION = "ACCOUNT_CONTEXT_RELEASE_IN_TRANSACTION";

/**
 * Row-level security S01, release rule v3 (PLAN §0.3; DECISIONS D58, D72): a client that carries a request's credential
 * goes back to the pool only idle and cleared. Released with an error by its caller, or not idle (`getTransactionStatus()`
 * pg 8.22.0: "I" idle, "T" in a block, "E" aborted, null unknown) — it is released WITH an error, so pg destroys it and
 * its session, the credential with it. Otherwise the credential is cleared first; a failed clear destroys it; and the
 * status is read AGAIN once the clear resolved, because a BEGIN the caller sent and did not await ran before the clear
 * and left the clear inside its block (a ROLLBACK there would restore the credential).
 */
function releaseAfterClearing(client: PoolClient, release: (error?: Error | boolean) => void,
  callerError: Error | boolean | undefined): void {
  if (callerError) {
    release(callerError);
    return;
  }
  if (client.getTransactionStatus() !== "I") {
    release(new Error(ACCOUNT_CONTEXT_RELEASE_IN_TRANSACTION));
    return;
  }
  // pg-pool listens for a checked-out client's errors only once it is back; the clear's own rejection reports them.
  const ignoreClientError = (): void => undefined;
  client.on("error", ignoreClientError);
  client.query("SELECT set_config($1,'',false)", [ACCOUNT_CREDENTIAL_SETTING]).then(() => {
    client.removeListener("error", ignoreClientError);
    release(client.getTransactionStatus() === "I" ? undefined : new Error(ACCOUNT_CONTEXT_RELEASE_IN_TRANSACTION));
  }, (failure: unknown) => {
    client.removeListener("error", ignoreClientError);
    release(failure instanceof Error ? failure : new Error(String(failure)));
  });
}

/** Sends the request's credential on a fresh checkout (a bind parameter, never query text) and arms the release rule. */
async function sendAccountCredential(client: PoolClient, credential: string): Promise<PoolClient> {
  const release = client.release.bind(client);
  try {
    await client.query("SELECT set_config($1,$2,false)", [ACCOUNT_CREDENTIAL_SETTING, credential]);
  } catch (error) {
    release(error instanceof Error ? error : new Error(String(error)));
    throw error;
  }
  let released = false;
  client.release = (error?: Error | boolean): void => {
    if (released) throw new Error("Release called on client which has already been released to the pool.");
    released = true;
    releaseAfterClearing(client, release, error);
  };
  return client;
}

/**
 * Row-level security S01 (PLAN §0.3, DECISIONS D28, D29): `crossAccount` names the pool's cross-account target (or
 * `setCrossAccountTarget` gives it one later). A statement goes to the pool's own connections iff a request scope is
 * active and no `crossAccount(...)` frame is; otherwise to the target. On its own connections, inside a scope whose
 * credential is set, each checkout (pool.query checks out internally) sends the credential first and the release rule
 * above clears it. A pool with no target behaves as before: no routing, no credential.
 */
export function createPool(
  connectionString: string,
  options: Readonly<{ max?: number; connectionTimeoutMillis?: number; name?: string; crossAccount?: Pool }> = {}
): Pool {
  if (options.max !== undefined
    && (!Number.isSafeInteger(options.max) || options.max < 1 || options.max > 100)) {
    throw new TypeError("DATABASE_POOL_MAX_INVALID");
  }
  if (options.connectionTimeoutMillis !== undefined
    && (!Number.isSafeInteger(options.connectionTimeoutMillis)
      || options.connectionTimeoutMillis < 1 || options.connectionTimeoutMillis > 600_000)) {
    throw new TypeError("DATABASE_POOL_CONNECTION_TIMEOUT_INVALID");
  }
  if (options.name !== undefined && !/^[a-z][a-z0-9:-]{0,47}$/u.test(options.name)) {
    throw new TypeError("DATABASE_POOL_NAME_INVALID");
  }
  const { name, crossAccount: crossAccountTarget, ...sizing } = options;
  const pool = new PgPool({ connectionString, ...sizing, ...(name === undefined ? {} : { application_name: name }) });
  const reportBusy = busyReporter(pool, name ?? "unnamed");
  let terminalFailure: TypedDomainError | undefined;

  pool.on("error", (error: Error) => {
    terminalFailure ??= typedPoolFailure(error);
    console.error(`[${DATABASE_POOL_FAILED}] ${terminalFailure.message}`);
  });

  const mutablePool = pool as unknown as { query: UntypedMethod; connect: UntypedMethod };
  const query = mutablePool.query.bind(pool);
  // pg-pool's query checks out through `this.connect` synchronously: that checkout belongs to the statement already
  // routed, so it takes this credential instead of being routed a second time (undefined: no such statement running).
  let statementCredential: string | null | undefined;
  const ownQuery = (credential: string | null, args: unknown[]): unknown => {
    if (terminalFailure !== undefined) return rejectKnownFailure(args, terminalFailure);
    const enclosing = statementCredential;
    statementCredential = credential;
    try {
      const callback = args.at(-1);
      if (typeof callback === "function") {
        const wrappedArgs = [...args];
        wrappedArgs[wrappedArgs.length - 1] = (error: unknown, ...values: unknown[]) => {
          callback(error === undefined || error === null ? error : typedQueryFailure(error), ...values);
        };
        return query(...wrappedArgs);
      }
      try {
        const result = query(...args);
        return result instanceof Promise
          ? result.catch((error: unknown) => Promise.reject(typedQueryFailure(error)))
          : result;
      } catch (error) {
        throw typedQueryFailure(error);
      }
    } finally {
      statementCredential = enclosing;
    }
  };

  const connect = mutablePool.connect.bind(pool);
  const ownConnect = (credential: string | null, args: unknown[]): unknown => {
    if (terminalFailure !== undefined) return rejectKnownFailure(args, terminalFailure);
    const callback = args.at(-1);
    if (typeof callback === "function") {
      return connect((error: unknown, client: PoolClient | undefined, release: unknown) => {
        if (error !== undefined && error !== null) reportBusy(error);
        if (credential === null || client === undefined || (error !== undefined && error !== null)) {
          callback(
            error === undefined || error === null ? error : typedPoolFailure(error),
            client === undefined ? undefined : wrapClientQueries(client),
            release
          );
          return;
        }
        sendAccountCredential(wrapClientQueries(client), credential).then(
          (carrying) => { callback(error, carrying, carrying.release); },
          (failure: unknown) => { callback(failure, undefined, () => undefined); }
        );
      });
    }
    try {
      const result = connect();
      if (!(result instanceof Promise)) return result;
      const checkedOut = result.then((client: PoolClient) => wrapClientQueries(client))
        .catch((error: unknown) => {
          reportBusy(error);
          return Promise.reject(typedPoolFailure(error));
        });
      return credential === null ? checkedOut : checkedOut.then((client) => sendAccountCredential(client, credential));
    } catch (error) {
      throw typedPoolFailure(error);
    }
  };

  mutablePool.query = (...args: unknown[]): unknown => {
    const route = accountContextRoute(pool);
    return route.kind === "target"
      ? onCrossAccountTarget(route.target, "query", args)
      : ownQuery(route.credential, args);
  };
  mutablePool.connect = (...args: unknown[]): unknown => {
    if (statementCredential !== undefined) return ownConnect(statementCredential, args);
    const route = accountContextRoute(pool);
    return route.kind === "target"
      ? onCrossAccountTarget(route.target, "connect", args)
      : ownConnect(route.credential, args);
  };
  registerAccountContextPool(pool, {
    target: crossAccountTarget,
    ownQuery: (...args: unknown[]) => ownQuery(null, args),
    ownConnect: (...args: unknown[]) => ownConnect(null, args)
  });

  return pool;
}

export function createSupportControlPlanePool(connectionString: string): Pool {
  const pool = new PgPool({
    connectionString,
    max: SUPPORT_CONTROL_PLANE_POOL.max,
    connectionTimeoutMillis: SUPPORT_CONTROL_PLANE_POOL.connectionTimeoutMillis,
    application_name: SUPPORT_CONTROL_PLANE_POOL.name,
    statement_timeout: 700,
    query_timeout: 750
  });
  pool.on("error", (error: Error) => {
    console.error(`[${DATABASE_POOL_FAILED}] ${typedPoolFailure(error).message}`);
  });
  return pool;
}

/**
 * Applies this code's pending migrations and replays the applied ones (migrations/lineage/README.md). Side-by-side spec
 * 2026-10-21 §5 ("database ahead", migration-ahead.ts): on a database a newer release moved forward by expand steps it
 * declared, it replays its own steps, applies nothing and reports those steps as `extraSteps`; `options.newerChain` (the
 * newer release's describeForwardSteps()) binds them to that release's own list.
 */
export async function migrate(pool: Pool, options: MigrateOptions = {}): Promise<MigrateReport> {
  const plan = await loadMigrationPlan();
  const compat = plan.manifest.compatibility;
  const client = await pool.connect();
  try {
    // Side-by-side spec 2026-10-21 §5 ("Each step runs on its own"): one migrator at a time, held for the session (not
    // one transaction) because the prologue and every forward step now commit on their own; released in `finally`.
    // Security fixes run 3 (NV-38): the lock is tried every 50 ms, never waited for inside a statement. A waiting
    // statement keeps its snapshot, and an outside-transaction step's concurrent index build on the holder's session
    // waits for every older snapshot, so the two would deadlock (40P01). Between tries this session holds no snapshot,
    // and a try never waits. No deadline, as before.
    for (;;) {
      const lock = await client.query<{ acquired: boolean }>("SELECT pg_try_advisory_lock(hashtextextended('debateai:schema-migrations', 0)) AS acquired");
      if (lock.rows[0]?.acquired === true) break;
      await new Promise<void>((resolve) => { setTimeout(resolve, 50); });
    }
    // The prologue: the ledger tables, the lineage and its receipts, the base recipe, 0108, 0110 and the replay of
    // every applied chain step, in one transaction with the 2 s lock wait (migration-transaction.ts). It returns the
    // applied prefix of the chain and the steps a newer release added (accepted in it, or refused).
    const prologue = await withMigrationStepTransaction(client, "PROLOGUE", async () => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS public.debateai_schema_migration (
          name text PRIMARY KEY CHECK (length(btrim(name)) > 0),
          applied_at timestamptz NOT NULL
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS public.debateai_schema_migration_resolution (
          logical_name text PRIMARY KEY,
          original_source_sha256 text NOT NULL CHECK(original_source_sha256 ~ '^[0-9a-f]{64}$'),
          resolution_id text NOT NULL,
          recipe_sha256 text NOT NULL CHECK(recipe_sha256 ~ '^[0-9a-f]{64}$'),
          executable_path text NOT NULL,
          executable_sha256 text NOT NULL CHECK(executable_sha256 ~ '^[0-9a-f]{64}$'),
          precondition_evidence_digest text NOT NULL CHECK(precondition_evidence_digest ~ '^[0-9a-f]{64}$'),
          postcondition_evidence_digest text NOT NULL CHECK(postcondition_evidence_digest ~ '^[0-9a-f]{64}$'),
          executed_at timestamptz NOT NULL
        )
      `);
      await client.query("REVOKE ALL ON public.debateai_schema_migration_resolution FROM PUBLIC");
      const resolutionAcl = await client.query<{ valid: boolean }>(`
        SELECT pg_get_userbyid(c.relowner)=current_user
          AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
            WHERE a.grantee<>c.relowner)
          AND NOT EXISTS(SELECT 1 FROM pg_roles service WHERE service.rolname LIKE 'debateai\\_%'
            AND service.oid<>c.relowner AND pg_has_role(service.oid,c.relowner,'MEMBER')) AS valid
        FROM pg_class c WHERE c.oid='public.debateai_schema_migration_resolution'::regclass
      `);
      if (resolutionAcl.rows[0]?.valid !== true) throw new Error("MIGRATION_RESOLUTION_ACL_DRIFT");
      const ledger = (await client.query<{ name: string }>("SELECT name FROM public.debateai_schema_migration ORDER BY name")).rows.map(({ name }) => name);
      // Side-by-side §5 ("database ahead"): the steps a newer release added after this code's last one are split off and
      // judged after the replay below; the lineage is identified from the rest, where any other unknown name still
      // refuses UNKNOWN_APPLIED_NAME.
      const { known: applied, extra } = splitLedger(plan, ledger);
      const resolutions = (await client.query<{
        logical_name: string; original_source_sha256: string; resolution_id: string; recipe_sha256: string;
        executable_path: string; executable_sha256: string; precondition_evidence_digest: string;
        postcondition_evidence_digest: string;
      }>("SELECT * FROM public.debateai_schema_migration_resolution ORDER BY logical_name")).rows;
      const lineage = identifyLineage(plan, applied, resolutions.map(({ logical_name }) => logical_name));
      const baseLineage=base108Lineage(lineage);
      const authLineage = lineage === "auth94" || lineage === "auth103" || lineage === "auth106";
      if (baseLineage === "auth106" || baseLineage === "integrated-original" || baseLineage === "integrated-compatibility" || baseLineage === "integrated-fresh-resolutions") await assertAuth106Catalog(client);
      if (lineage === "dev95") {
        // Retained active, expired and consumed withdrawal grants all block the
        // immutable Auth CHECK replacements. The lock keeps the predicate stable.
        await client.query("LOCK TABLE identity.step_up_grant IN SHARE ROW EXCLUSIVE MODE");
        const retained = await client.query<{ retained: boolean }>(
          "SELECT EXISTS(SELECT 1 FROM identity.step_up_grant WHERE action='WITHDRAW_SUBSCRIPTION') retained"
        );
        if (retained.rows[0]?.retained) throw new Error("MIGRATION_WITHDRAWAL_ROWS_RETAINED");
      }
      if (baseLineage === "integrated-fresh-resolutions") {
        for (const body of plan.manifest.transactionBodies) {
          const receipt = resolutions.find(({ logical_name }) => logical_name === body.logicalName);
          if (receipt?.original_source_sha256 !== plan.sources.get(body.logicalName)!.sha256
            || receipt.resolution_id !== body.resolutionId || receipt.recipe_sha256 !== plan.recipeSha256
            || receipt.executable_path !== body.executablePath || receipt.executable_sha256 !== body.executableSha256
            || receipt.precondition_evidence_digest !== transactionBodyPreconditionDigest(plan, body.logicalName)
            || receipt.postcondition_evidence_digest !== await transactionBodyPostconditionEvidence(client, body.logicalName)) {
            throw new Error("MIGRATION_RESOLUTION_BINDING_DRIFT");
          }
        }
      }
      if (baseLineage === "integrated-compatibility") {
        const receipt = resolutions[0];
        const source = plan.sources.get(compat.logicalName)!;
        if (receipt?.original_source_sha256 !== source.sha256 || receipt.resolution_id !== compat.resolutionId
          || receipt.recipe_sha256 !== plan.recipeSha256 || receipt.executable_path !== compat.executablePath
          || receipt.executable_sha256 !== compat.executableSha256
          || !(["auth94", "auth103", "auth106"] as const)
            .some((cohort) => receipt.precondition_evidence_digest === compatibilityPreconditionDigest(plan, cohort))
          || receipt.postcondition_evidence_digest !== await lineageEvidence(client)) {
          throw new Error("MIGRATION_RESOLUTION_BINDING_DRIFT");
        }
      }
      const appliedSet = new Set(applied);
      const resolvedSet = new Set(resolutions.map(({ logical_name }) => logical_name));
      for (const name of plan.manifest.order) {
        if (appliedSet.has(name) || resolvedSet.has(name)) continue;
        const body = lineage === "fresh" ? plan.manifest.transactionBodies.find(({ logicalName }) => logicalName === name) : undefined;
        if (body !== undefined) {
          const terminal = [...appliedSet,...resolvedSet].sort();
          const preceding = plan.manifest.order.slice(0,plan.manifest.order.indexOf(name)).sort();
          if (terminal.length !== preceding.length || terminal.some((entry,index) => entry !== preceding[index])) {
            throw new Error("MIGRATION_TRANSACTION_BODY_ORDER_DRIFT");
          }
          await client.query(plan.transactionBodySql.get(name)!);
          const postconditionEvidence = await transactionBodyPostconditionEvidence(client,name);
          await client.query(`
            INSERT INTO public.debateai_schema_migration_resolution
            (logical_name,original_source_sha256,resolution_id,recipe_sha256,executable_path,executable_sha256,
             precondition_evidence_digest,postcondition_evidence_digest,executed_at)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp())
          `,[name,plan.sources.get(name)!.sha256,body.resolutionId,plan.recipeSha256,body.executablePath,
            body.executableSha256,transactionBodyPreconditionDigest(plan,name),postconditionEvidence]);
          resolvedSet.add(name);
          continue;
        }
        if (name === compat.logicalName && authLineage) {
          const source = plan.sources.get(name)!;
          const preconditionEvidence = compatibilityPreconditionDigest(plan, lineage);
          if (preconditionEvidence !== sha256(JSON.stringify({ lineage, applied: [...appliedSet].sort(), source: source.sha256 }))) {
            throw new Error("MIGRATION_COMPATIBILITY_ORDER_DRIFT");
          }
          await client.query(plan.compatibilitySql);
          const postconditionEvidence = await lineageEvidence(client);
          await client.query(`
            INSERT INTO public.debateai_schema_migration_resolution
            (logical_name,original_source_sha256,resolution_id,recipe_sha256,executable_path,executable_sha256,
             precondition_evidence_digest,postcondition_evidence_digest,executed_at)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp())
          `,[name,source.sha256,compat.resolutionId,plan.recipeSha256,compat.executablePath,
            compat.executableSha256,preconditionEvidence,postconditionEvidence]);
          resolvedSet.add(name);
          continue;
        }
        await client.query(plan.sources.get(name)!.sql);
        await client.query(
          "INSERT INTO public.debateai_schema_migration (name, applied_at) VALUES ($1, statement_timestamp())",
          [name]
        );
        appliedSet.add(name);
      }
      if (authLineage) {
        const final = await lineageEvidence(client);
        await client.query("UPDATE public.debateai_schema_migration_resolution SET postcondition_evidence_digest=$1 WHERE logical_name=$2",[final,compat.logicalName]);
      }
      // PR-54: once a forward step after 0108 is applied, its verifier supersedes the sealed one (lineage/README.md).
      const forwardVerifierSql = effectiveForwardVerifierSql(plan, appliedSet);
      if (forwardVerifierSql === undefined) await client.query(plan.effectiveCapabilityVerifierSql);
      else await client.query(forwardVerifierSql);
      await applyForward108(client,plan,lineage,new Set([...appliedSet,...resolvedSet]));
      await applyForward110(client,plan,lineage,new Set([...appliedSet,...resolvedSet]));
      const replayed = await replayForwardChain(client,plan,new Set([...appliedSet,...resolvedSet]),extra);
      // Accepted only when every rule of migration-ahead.ts holds (one newer release, expand and keeps-verifier steps
      // chained from this code's last one, this code's verifier still in force), else DATABASE_AHEAD_NOT_ACCEPTED and
      // the prologue rolls back. Accepted, every step of this code is applied, so nothing below is pending.
      await assertDatabaseAheadAccepted(client,plan,appliedSet,extra,options);
      return { done: replayed, extra };
    });
    let done = prologue.done;
    const appliedSteps: string[] = [];
    // Each pending step in its own transaction: a step's locks end with it, a step that fails (or a kill) leaves every
    // earlier step committed, and the next run continues at the next step. A lock wait that ran out is tried again,
    // five tries, then MIGRATION_LOCK_TIMEOUT names the step.
    const pending = pendingForwardSteps(plan, done);
    for (const step of pending) {
      // n1 outside-transaction: the concurrent index build runs on the session first; the step transaction then
      // refuses unless that index is valid, and records the step like any other.
      if (step.n1.outsideTransaction) {
        await withMigrationLockRetry(step.name, () => runOutsideTransactionStep(client, step));
      }
      const before = done;
      await withMigrationStepTransaction(client, step.name, async () => {
        const compatEvidenceBeforeStep = await lineageEvidence(client);
        await applyForwardStep(client,plan,step,before);
        // data-export 0115 (V-41; the re-seal is V-28's): a chain step that moves lineageEvidence
        // (step_up_grant_action_check, valid_consumer_authorization_internal) re-seals the compatibility row it moved,
        // in the step's own transaction (side-by-side §5), so the row is never stale between steps; the prologue's
        // check guards every later run (V-18).
        const compatEvidenceAfterStep = await lineageEvidence(client);
        if (compatEvidenceAfterStep !== compatEvidenceBeforeStep) {
          await client.query("UPDATE public.debateai_schema_migration_resolution SET postcondition_evidence_digest=$1 WHERE logical_name=$2",[compatEvidenceAfterStep,compat.logicalName]);
        }
      });
      done = [...before, step];
      appliedSteps.push(step.name);
    }
    return Object.freeze({ appliedSteps: Object.freeze(appliedSteps), extraSteps: prologue.extra });
  } finally {
    // A session lock must never outlive the run: when the unlock cannot be sent, the connection is destroyed, which
    // ends the session and its lock, and the run's own outcome (its refusal, or success) stands.
    const unlocked = await client.query("SELECT pg_advisory_unlock(hashtextextended('debateai:schema-migrations', 0))")
      .then(() => true, () => false);
    if (unlocked) client.release();
    else client.release(true);
  }
}

export async function withWriteTransaction<T>(
  pool: Pool,
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await writeTransaction.run(true, () => operation(client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * `withWriteTransaction` on a connection the caller already holds (a session lease's): BEGIN, the operation, COMMIT,
 * or ROLLBACK on failure, under the same write-transaction marker, so `assertNoOpenWriteTransaction` refuses a
 * provider call inside it exactly as it does inside `withWriteTransaction`. The connection is NOT released here: its
 * owner (the lease) releases it after its own last use.
 */
export async function withWriteTransactionOn<T>(
  client: PoolClient,
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  try {
    await client.query("BEGIN");
    const result = await writeTransaction.run(true, () => operation(client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export function assertNoOpenWriteTransaction(): void {
  if (writeTransaction.getStore() === true) {
    throw new TypedDomainError("PROVIDER_CALL_INSIDE_TRANSACTION", "A provider call cannot run inside a write transaction");
  }
}

export async function allocateSequence(client: PoolClient): Promise<number> {
  const result = await client.query<{ sequence: string }>("SELECT ledger.allocate_sequence() AS sequence");
  const value = result.rows[0]?.sequence;
  if (value === undefined) throw new TypedDomainError("SEQUENCE_ALLOCATION_FAILED", "No sequence was allocated");
  return Number(value);
}

/**
 * Model scorecard §2.3 (migration 0090) — THE PROMPT OF ONE MODEL-CALL ATTEMPT.
 *
 * `ledger.call_prompt` is a content carrier in 0063's mechanism. For a run with
 * content encryption the stored row carries the sentinel and a NULL
 * fingerprint, and BOTH the prompt text and its fingerprint live inside the
 * attested envelope: a readable fingerprint would be a digest of private
 * content, the locator 0040 replaced with random bytes on
 * `ledger_entry.input_hash`. A legacy run keeps both in the clear. Erasure is
 * inherited: the envelope is unreadable once the run key is shredded, and the
 * erasure barrier (with the content lease below) refuses a new row once the
 * run's private content is gone.
 */
export interface CallPromptInput {
  readonly runId: string;
  /** The gateway attempt the prompt was sent on: the row's primary key, a lower-case uuid. */
  readonly attemptId: string;
  /** The `messages` member exactly as it was serialised into the request body. */
  readonly promptText: string;
  /** `canonicalPromptFingerprint(messages)` (@debateai/scorecard): 64 lower-case hex characters. */
  readonly promptFingerprint: string;
}

export type CallPromptRecord = Readonly<{
  runId: string;
  attemptId: string;
  promptText: string;
  promptFingerprint: string;
}>;

const CALL_PROMPT_ATTEMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const CALL_PROMPT_FINGERPRINT = /^[0-9a-f]{64}$/u;

export async function insertCallPrompt(pool: Pool, input: CallPromptInput): Promise<void> {
  // The attestation binds the envelope to `attempt_id::text`, which Postgres
  // renders lower-case; an upper-case id would seal an envelope no row accepts.
  if (!CALL_PROMPT_ATTEMPT_ID.test(input.attemptId)
    || !CALL_PROMPT_FINGERPRINT.test(input.promptFingerprint)
    || typeof input.promptText !== "string" || input.promptText.length === 0) {
    throw new TypeError("CALL_PROMPT_INPUT_INVALID");
  }
  await withRunContentLease(pool, [input.runId], async () => {
    const content = await encryptAttestedContentForRun(
      pool, input.runId, "ledger.call_prompt", input.attemptId,
      { promptText: input.promptText, promptFingerprint: input.promptFingerprint }
    );
    await pool.query(
      `INSERT INTO ledger.call_prompt (
         attempt_id, run_id, prompt_fingerprint, prompt_text,
         content_ciphertext, content_attestation
       ) VALUES ($1,$2,$3,$4,$5::jsonb,$6)`,
      [
        input.attemptId, input.runId,
        content === null ? input.promptFingerprint : null,
        content === null ? input.promptText : CONTENT_CIPHERTEXT_SENTINEL,
        content === null ? null : JSON.stringify(content.envelope),
        content?.attestation ?? null
      ]
    );
  });
}

export async function readCallPrompt(pool: Pool, attemptId: string): Promise<CallPromptRecord | null> {
  if (!CALL_PROMPT_ATTEMPT_ID.test(attemptId)) throw new TypeError("CALL_PROMPT_INPUT_INVALID");
  const row = (await pool.query<{
    run_id: string;
    prompt_fingerprint: string | null;
    prompt_text: string;
    content_ciphertext: CryptoEnvelope | null;
  }>(
    `SELECT run_id, prompt_fingerprint, prompt_text, content_ciphertext
     FROM ledger.call_prompt WHERE attempt_id=$1`,
    [attemptId]
  )).rows[0];
  if (row === undefined) return null;
  const content = await decryptContentForRun<Readonly<{ promptText?: unknown; promptFingerprint?: unknown }>>(
    pool, row.run_id, "ledger.call_prompt", attemptId, row.content_ciphertext,
    { promptText: row.prompt_text, promptFingerprint: row.prompt_fingerprint }
  );
  if (typeof content.promptText !== "string"
    || typeof content.promptFingerprint !== "string"
    || !CALL_PROMPT_FINGERPRINT.test(content.promptFingerprint)) {
    throw new TypeError("CALL_PROMPT_RECORD_INVALID");
  }
  return Object.freeze({
    runId: row.run_id,
    attemptId,
    promptText: content.promptText,
    promptFingerprint: content.promptFingerprint
  });
}

/**
 * Model scorecard §2.4 (migration 0090) — THE ROLE ASSIGNMENT PINNED ON A RUN.
 *
 * An append-only side table the API writes ONCE, after the run row exists and
 * before its first work item is enqueued. It is not a column of core.run,
 * because a column would need the in-database encrypted-run creator redefined,
 * and a replay of 0040 or 0067 would silently restore the older body. The
 * assignment holds engine identifiers only — provider refs, model ids,
 * candidate ids, levels — never debate text. Its shape is `RoleAssignmentSchema`
 * (@debateai/scorecard), which this package cannot import: the writer takes
 * an already validated object and the reader returns it undecoded.
 */
export interface RunRoleAssignmentInput {
  readonly runId: string;
  /** A `RoleAssignment` (@debateai/scorecard), validated by the caller. */
  readonly assignment: Readonly<Record<string, unknown>>;
  readonly strength: ModelStrength;
  readonly steppedDown: boolean;
}

export type RunRoleAssignmentRecord = Readonly<{
  runId: string;
  assignment: unknown;
  strength: ModelStrength;
  steppedDown: boolean;
  createdAt: Date;
}>;

function isModelStrength(value: unknown): value is ModelStrength {
  return typeof value === "string" && (MODEL_STRENGTHS as readonly string[]).includes(value);
}

export async function insertRunRoleAssignment(
  executor: Pick<Pool, "query"> | PoolClient,
  input: RunRoleAssignmentInput
): Promise<void> {
  if (typeof input.assignment !== "object" || input.assignment === null
    || Array.isArray(input.assignment)
    || !isModelStrength(input.strength)
    || typeof input.steppedDown !== "boolean") {
    throw new TypeError("RUN_ROLE_ASSIGNMENT_INVALID");
  }
  await executor.query(
    `INSERT INTO core.run_role_assignment (run_id, assignment, strength, stepped_down)
     VALUES ($1,$2::jsonb,$3,$4)`,
    [input.runId, JSON.stringify(input.assignment), input.strength, input.steppedDown]
  );
}

export async function readRunRoleAssignment(
  executor: Pick<Pool, "query"> | PoolClient,
  runId: string
): Promise<RunRoleAssignmentRecord | null> {
  const row = (await executor.query<{
    run_id: string;
    assignment: unknown;
    strength: string;
    stepped_down: boolean;
    created_at: Date;
  }>(
    `SELECT run_id, assignment, strength, stepped_down, created_at
     FROM core.run_role_assignment WHERE run_id=$1`,
    [runId]
  )).rows[0];
  if (row === undefined) return null;
  if (!isModelStrength(row.strength)) throw new TypeError("RUN_ROLE_ASSIGNMENT_INVALID");
  return Object.freeze({
    runId: row.run_id,
    assignment: row.assignment,
    strength: row.strength,
    steppedDown: row.stepped_down,
    createdAt: row.created_at
  });
}

/** Role rotation (spec 2026-10-11, Part 3): one pinned role. */
export type RunRoleRotationRole = Readonly<{ providerRef: string; modelId: string; maker: string }>;
/**
 * The pin `core.run_role_rotation` holds for one rotated debate. Structurally a `RotatedRoles` (@debateai/scorecard)
 * plus `runId`, so the API passes `{ runId, ...rotated }`. `eligibleModelIds`: the eligible members' model ids at
 * admission; repeats allowed (two makers may serve one model id, ruling E).
 *
 * Opener rotation (spec 2026-10-11 Part 2, option B; owner rulings R2, R5, R6): the array is written in the
 * debate's position order, so its FIRST entry is the opener (root position 0), which has no column of its own;
 * the runner seats the debaters in this order. 0114's own comment still says "in panel order" (its bytes are
 * pinned by the lineage manifest): a pin written before the opener rotated is in panel order, and its first
 * entry was that debate's actual opener, so both read the same way.
 */
export type RunRoleRotationInput = Readonly<{
  runId: string; rule: "LEAST_SHARE_SEEDED_TIE_V1";
  answerWriter: RunRoleRotationRole; answerChecker: RunRoleRotationRole;
  storyteller: RunRoleRotationRole; storyChecker: RunRoleRotationRole;
  eligibleModelIds: readonly string[];
}>;
export type RunRoleRotationRecord = RunRoleRotationInput & Readonly<{ createdAt: Date }>;
/** The four rotated roles and the opener (root position 0, read off each pin's first eligible entry). */
export type RoleRotationCountRole = "ANSWER_WRITER" | "ANSWER_CHECKER" | "STORYTELLER" | "STORY_CHECKER" | "OPENER";
/** One model in one role: pins naming it (`picked`) out of pins whose eligible list holds it (`eligible`). */
export type RunRoleRotationTally = Readonly<{ picked: number; eligible: number }>;
/** Per role, per model id; the shape of `RoleRotationCounts` (@debateai/scorecard), which db does not depend on. */
export type RunRoleRotationCounts = Readonly<Record<RoleRotationCountRole, Readonly<Record<string, RunRoleRotationTally>>>>;

const ROLE_ROTATION_RULE = "LEAST_SHARE_SEEDED_TIE_V1";
const ROLE_ROTATION_COUNT_ROLES: readonly RoleRotationCountRole[] = ["ANSWER_WRITER", "ANSWER_CHECKER", "STORYTELLER", "STORY_CHECKER", "OPENER"];

/** Non-blank after trim and at most 256 characters: as strict as the 0114 CHECKs (JS trims more, counts UTF-16 units). */
const isRotationText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length >= 1 && value.length <= 256;

const isRotationRole = (value: unknown): value is RunRoleRotationRole => typeof value === "object" && value !== null
  && ["providerRef", "modelId", "maker"].every((key) => isRotationText((value as Record<string, unknown>)[key]));

/** The 0114 CHECKs, in TypeScript, so a malformed pin is refused before the database. */
function assertRotationShape(input: Omit<RunRoleRotationInput, "runId">): void {
  const picks = [input.answerWriter, input.answerChecker, input.storyteller, input.storyChecker];
  const eligible: unknown = input.eligibleModelIds;
  const eligibleOk = Array.isArray(eligible) && eligible.length >= 2 && eligible.length <= 16
    && Array.from({ length: eligible.length }, (_, index) => eligible[index] as unknown).every(isRotationText);
  if (input.rule !== ROLE_ROTATION_RULE
    || !picks.every(isRotationRole)
    || input.answerChecker.maker === input.answerWriter.maker
    || input.storyChecker.maker === input.storyteller.maker
    || !eligibleOk
    || !picks.every((pick) => (eligible as readonly string[]).includes(pick.modelId))) {
    throw new TypeError("RUN_ROLE_ROTATION_INVALID");
  }
}

export async function insertRunRoleRotation(executor: Pick<Pool, "query"> | PoolClient, input: RunRoleRotationInput): Promise<void> {
  assertRotationShape(input);
  const roles = [input.answerWriter, input.answerChecker, input.storyteller, input.storyChecker]
    .flatMap((pick) => [pick.providerRef, pick.modelId, pick.maker]);
  await executor.query(
    `INSERT INTO core.run_role_rotation (run_id, rule,
       writer_provider_ref, writer_model_id, writer_maker, checker_provider_ref, checker_model_id, checker_maker,
       storyteller_provider_ref, storyteller_model_id, storyteller_maker,
       story_checker_provider_ref, story_checker_model_id, story_checker_maker, eligible_model_ids)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::text[])`,
    [input.runId, input.rule, ...roles, [...input.eligibleModelIds]]
  );
}

export async function readRunRoleRotation(executor: Pick<Pool, "query"> | PoolClient, runId: string): Promise<RunRoleRotationRecord | null> {
  const row = (await executor.query<Record<string, string> & { eligible_model_ids: string[]; created_at: Date }>(
    `SELECT run_id, rule, writer_provider_ref, writer_model_id, writer_maker, checker_provider_ref, checker_model_id, checker_maker,
            storyteller_provider_ref, storyteller_model_id, storyteller_maker,
            story_checker_provider_ref, story_checker_model_id, story_checker_maker, eligible_model_ids, created_at
     FROM core.run_role_rotation WHERE run_id=$1`,
    [runId]
  )).rows[0];
  if (row === undefined) return null;
  const pick = (prefix: string): RunRoleRotationRole => Object.freeze({
    providerRef: row[`${prefix}_provider_ref`]!, modelId: row[`${prefix}_model_id`]!, maker: row[`${prefix}_maker`]!
  });
  const record = {
    runId: row.run_id!, rule: row.rule as typeof ROLE_ROTATION_RULE,
    answerWriter: pick("writer"), answerChecker: pick("checker"), storyteller: pick("storyteller"), storyChecker: pick("story_checker"),
    eligibleModelIds: Object.freeze(Array.isArray(row.eligible_model_ids) ? [...row.eligible_model_ids] : []) as readonly string[]
  };
  assertRotationShape(record);
  return Object.freeze({ ...record, createdAt: row.created_at });
}

/**
 * Per role, per model id: `picked` = pins naming it in that role; `eligible` = pins whose eligible list holds it, each
 * pin counted once per model id (ruling E). One query, both aggregates; a model eligible but never picked in a role
 * answers `picked: 0`, and (never in a lawful table) a model picked but never eligible answers `eligible: 0`.
 * OPENER (spec 2026-10-11 Part 2, option B): `picked` = pins whose first eligible entry is the model
 * (`eligible_model_ids[1]`, SQL arrays count from 1), `eligible` as for the four roles. Pins written before
 * the opener rotated count too (owner ruling R6): their first entry was the debate's actual opener.
 *
 * Task 12 item 5: it runs on one dedicated connection from the pool, in a short read transaction whose
 * `statement_timeout` is SET LOCAL (it ends with the transaction and never leaks into the pool), so a slow tally
 * cannot hold an ask: the timeout is rethrown and admission refuses with its one-minute
 * ASK_MODEL_CANDIDATE_UNAVAILABLE. A pool that hands out no connection rethrows its busy failure unchanged
 * (ruling H: SERVICE_BUSY). ROLLBACK on any failure; a failed ROLLBACK destroys the connection. Always released.
 * (A per-role tally table is a later optimisation, spec Part 3.)
 */
export async function readRoleRotationCounts(pool: Pick<Pool, "connect">): Promise<RunRoleRotationCounts> {
  return crossAccount("X24", async () => {
    const client = await pool.connect();
    let destroy: unknown;
    let rows: { role: RoleRotationCountRole; model_id: string; picked: number; eligible: number }[];
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '5s'");
      rows = await queryRoleRotationCounts(client);
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch (rollbackFailure) { destroy = rollbackFailure; }
      throw error;
    } finally {
      client.release(destroy as Error | undefined);
    }
    const counts = new Map(ROLE_ROTATION_COUNT_ROLES.map((role) => [role, new Map<string, RunRoleRotationTally>()]));
    for (const row of rows) {
      const byModel = counts.get(row.role);
      if (byModel === undefined || !Number.isSafeInteger(row.picked) || !Number.isSafeInteger(row.eligible)) {
        throw new TypeError("RUN_ROLE_ROTATION_INVALID");
      }
      byModel.set(row.model_id, Object.freeze({ picked: row.picked, eligible: row.eligible }));
    }
    return Object.freeze(Object.fromEntries([...counts].map(([role, byModel]) =>
      [role, Object.freeze(Object.fromEntries(byModel))]))) as RunRoleRotationCounts;
  });
}

async function queryRoleRotationCounts(client: PoolClient) {
  return (await client.query<{ role: RoleRotationCountRole; model_id: string; picked: number; eligible: number }>(
    `WITH picked AS (
       SELECT pick.role, pick.model_id, count(*)::integer AS picked
       FROM core.run_role_rotation
       CROSS JOIN LATERAL (VALUES ('ANSWER_WRITER', writer_model_id), ('ANSWER_CHECKER', checker_model_id),
         ('STORYTELLER', storyteller_model_id), ('STORY_CHECKER', story_checker_model_id),
         ('OPENER', eligible_model_ids[1])) AS pick(role, model_id)
       GROUP BY pick.role, pick.model_id),
     eligible AS (
       SELECT role.role, listed.model_id, count(*)::integer AS eligible
       FROM (SELECT DISTINCT run_id, unnest(eligible_model_ids) AS model_id FROM core.run_role_rotation) AS listed
       CROSS JOIN (VALUES ('ANSWER_WRITER'), ('ANSWER_CHECKER'), ('STORYTELLER'), ('STORY_CHECKER'), ('OPENER')) AS role(role)
       GROUP BY role.role, listed.model_id)
     SELECT coalesce(picked.role, eligible.role) AS role, coalesce(picked.model_id, eligible.model_id) AS model_id,
            coalesce(picked.picked, 0) AS picked, coalesce(eligible.eligible, 0) AS eligible
     FROM picked FULL JOIN eligible ON eligible.role = picked.role AND eligible.model_id = picked.model_id`
  )).rows;
}

export interface InitialBatteryRow {
  readonly batteryRowId: string;
  readonly predicateRef: string;
  readonly openingState: ActivationState;
  readonly predicateInputs: Readonly<Record<string, unknown>>;
  readonly skipEvidence: Readonly<Record<string, unknown>> | null;
}

export interface StartRunInput {
  readonly questionLine: string;
  readonly argumentLanguageTag?: string;
  readonly argumentLanguageName?: string;
  readonly principal: RunCreationPrincipal;
  readonly sessionId: string;
  readonly callerScope: "ASKER" | "OPERATOR";
  readonly asOf: Date;
  readonly askerRiskTier: RiskTier;
  readonly effectiveRiskTier: RiskTier;
  readonly tierSource: TierSource;
  readonly tierProvenanceRef: string;
  readonly compositionBudgetTier: CompositionBudgetTier;
  readonly planTier?: "free" | "premium";
  readonly depthParams: Readonly<Record<string, unknown>>;
  readonly discoveredPanel: readonly DiscoveredPanelMember[];
  readonly strangerSampleRate: number;
  readonly envelopeBasis: Readonly<Record<string, unknown>>;
  readonly registerVersion: number;
  readonly batteryVersion: string;
  readonly batteryRows: readonly InitialBatteryRow[];
  readonly askContract?: Readonly<Record<string, unknown>>;
  /**
   * The release that runs this debate (side-by-side spec §1, migration 0123): written once into core.run.release_key, in
   * the same INSERT as registerVersion. When present it must be a well-formed key (`legacy` and malformed keys refuse
   * with RELEASE_KEY_INVALID before any SQL). When absent the column default `legacy` applies, which no runner serves,
   * so a forgotten admission path fails loudly downstream.
   */
  readonly releaseKey?: string;
  /**
   * Security review F2 (migration 0171): this run is a dig, a debate dug from another (an ask with a parent or a public
   * parent). Sent as the `digRun` key of 0123's core.create_encrypted_run document, which 0171 patched to write the
   * dig's own row (identity.dig_run) right after the run's ownership event, in the same statement as the run, so no
   * sign-out, failure or crash between the start and the join can leave a dig unmarked. Only an owner's run can carry
   * it: a legacy asker's run owns no account, and is refused RUN_DIG_REQUIRES_OWNER before any SQL. A database
   * without 0171 refuses the document (its closed key list), surfaced as RUN_OWNER_INVALID, so a dig never starts
   * unmarked there either. A re-admission needs none: 0171 marks the new run of a dig from the run it re-admits.
   */
  readonly digRun?: true;
  /**
   * The id the run is made with, when the caller chose it first (a dig kept on a private copy: its reservation names the run before the
   * run exists, 0262). A well-formed UUID v4 the database has never seen as a run, else the start is refused before anything is written;
   * absent, a fresh one.
   */
  readonly runId?: string;
}

/**
 * Side-by-side uploads spec 2026-10-21 §4, O3 (plan C task C10) — A WAITING DEBATE'S ASK, AS IT WAS STORED: the
 * columns its run row was written with and its decrypted content (`questionLine`, `askContract`). The API rebuilds the
 * ask from it and re-evaluates it under the current release (apps/api/src/readmission.ts); C11 starts the re-admitted
 * run from the plan. `askerRiskTier`, `tierSource` and `tierProvenanceRef` are the columns as written (the asker's risk
 * tier, the admitted tier source and provenance); `contentEncrypted` says the question and contract came from the
 * run's envelope, so the new run must be encrypted too. Content: only `questionLine` and `askContract` carry any.
 */
export type StoredAsk = Readonly<{
  runId: string;
  releaseKey: string;
  registerVersion: number;
  questionLine: string;
  askContract: Readonly<Record<string, unknown>>;
  askerId: string;
  sessionId: string;
  callerScope: "ASKER" | "OPERATOR";
  asOf: Date;
  askerRiskTier: RiskTier;
  tierSource: TierSource;
  tierProvenanceRef: string;
  compositionBudgetTier: CompositionBudgetTier;
  planTier: "free" | "premium" | null;
  depthParams: Readonly<Record<string, unknown>>;
  argumentLanguageTag: string;
  argumentLanguageName: string;
  contentEncrypted: boolean;
}>;

/**
 * Whose new run `startRun` writes. A server principal's `carryOn` (V4 start step, 0163, plan 2026-11-03 Task 56a) makes the run a carry-on
 * dig of `parentRunId`'s chosen path `pathId`: its key is provisioned from the debate's own binding (the same user and identity session,
 * signed out or not), so no live session is needed and `sessionId` is not read; the debate must be the principal's own.
 */
export type RunCreationPrincipal =
  | Readonly<{
      readonly kind: "server"; readonly userId: string; readonly ownerRef: string;
      readonly carryOn?: Readonly<{ parentRunId: string; pathId: string }>;
    }>
  | Readonly<{ readonly kind: "legacy"; readonly legacyAskerId: string }>;

/**
 * Side-by-side spec §4, O3 (plan C task C11): whose NEW run a re-admission writes. An owner's run is encrypted and its
 * key is provisioned from the OLD run's identity binding (0123's core.prepare_readmitted_run_key_provision: the same
 * user and identity session, no live session needed); a legacy asker's run copies the old row's asker id, session and
 * caller scope (core.run_supersession's guard refuses an edge between two people).
 */
export type ReadmissionPrincipal =
  | Readonly<{ kind: "readmitted-owner"; ownerRef: string }>
  | Readonly<{ kind: "legacy"; legacyAskerId: string }>;

export type StartReadmittedRunInput = Omit<StartRunInput, "principal" | "sessionId" | "callerScope"> &
  Readonly<{ fromRunId: string; principal: ReadmissionPrincipal }>;

/** The codes 0123's re-admission key provision refuses with (55000, MESSAGE = code), surfaced typed. */
const READMISSION_REFUSALS: ReadonlySet<string> = new Set([
  "RUN_READMISSION_INVALID", "RUN_READMISSION_OWNER_GONE", "RUN_READMISSION_TAKEN"
]);

/** The codes 0163's carry-on dig key provision refuses with (55000, MESSAGE = code), surfaced typed as the re-admission's are. */
const CARRY_ON_DIG_REFUSALS: ReadonlySet<string> = new Set([
  "CARRY_ON_DIG_INVALID", "CARRY_ON_DIG_OWNER_GONE", "CARRY_ON_DIG_TAKEN"
]);

/**
 * Who a new run row belongs to, decided before anything is written. `plain`: a legacy asker's run in the clear.
 * `encrypted`: an owner's run, whose key provision `prepare` opens on the executor it is given and answers the
 * execution ref and the user the content key is provisioned for (without a configured cipher such a run is refused
 * RUN_CONTENT_ENCRYPTION_REQUIRED, inside the transaction, as before).
 */
type RunRowIdentity =
  | Readonly<{ kind: "plain"; askerId: string; sessionId: string; callerScope: "ASKER" | "OPERATOR" }>
  | Readonly<{
      kind: "encrypted"; ownerRef: string; callerScope: "ASKER" | "OPERATOR";
      prepare(executor: Pick<Pool, "query"> | PoolClient, runId: string): Promise<Readonly<{ executionRef: string; userId: string }>>;
    }>;

export interface RunOwnershipAccess {
  readonly ownerRef: string | null;
  readonly legacyAskerId: string | null;
}

export type RunOwnershipInput = RunOwnershipAccess | string;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RAW_USER_ASKER = /^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVED_IDENTITY_ASKER = /^(?:user|owner):/i;

export function normalizeRunOwnership(input: RunOwnershipInput): RunOwnershipAccess {
  const candidate = typeof input === "string"
    ? { ownerRef: null, legacyAskerId: input }
    : input;
  const ownerRef = candidate.ownerRef;
  const legacyAskerId = candidate.legacyAskerId;
  const hasOwner = ownerRef !== null;
  const hasLegacy = legacyAskerId !== null;
  if (hasOwner === hasLegacy) throw new TypeError("RUN_OWNERSHIP_PRINCIPAL_INVALID");
  if (hasOwner && !UUID_V4.test(ownerRef)) throw new TypeError("RUN_OWNER_REF_INVALID");
  if (hasLegacy && (legacyAskerId.trim() === "" || RESERVED_IDENTITY_ASKER.test(legacyAskerId))) {
    throw new TypeError("RUN_LEGACY_ASKER_INVALID");
  }
  return Object.freeze({ ownerRef, legacyAskerId });
}

const OWNER_ASK_ADMISSION_NAMESPACE = "debateai:owner-ask-admission:v1:" as const;

export interface OwnerAskAdmissionLease {
  readonly key: string;
  readonly client: PoolClient;
  release(): Promise<void>;
}

function ownerAskAdmissionKey(input:RunOwnershipInput):string {
  const access=normalizeRunOwnership(input);
  return access.ownerRef !== null
    ? `${OWNER_ASK_ADMISSION_NAMESPACE}owner:${access.ownerRef}`
    : `${OWNER_ASK_ADMISSION_NAMESPACE}legacy:${access.legacyAskerId!}`;
}

export async function acquireOwnerAskAdmissionLease(
  pool:Pool,input:RunOwnershipInput
):Promise<OwnerAskAdmissionLease> {
  const key=ownerAskAdmissionKey(input);
  const client=await pool.connect();
  let acquired=false;
  let released=false;
  let backendFailure:Error|undefined;
  const reportBackendFailure=(error:Error):void => { backendFailure ??= error; };
  client.on("error",reportBackendFailure);
  const release=async ():Promise<void> => {
    if (released) return;
    released=true;
    let failure:unknown=backendFailure;
    if (failure === undefined && acquired) {
      try {
        const result=await client.query<{ unlocked:boolean }>(
          "SELECT pg_advisory_unlock(hashtextextended($1,0)) AS unlocked",[key]
        );
        if (result.rows[0]?.unlocked !== true) {
          failure=new TypeError("OWNER_ASK_ADMISSION_LEASE_UNLOCK_FAILED");
        }
      } catch (error) {
        failure=error;
      }
    }
    client.removeListener("error",reportBackendFailure);
    if (failure === undefined) client.release();
    else client.release(failure instanceof Error
      ? failure : new Error("OWNER_ASK_ADMISSION_LEASE_UNLOCK_FAILED"));
    if (failure !== undefined) throw failure;
  };
  try {
    await client.query(
      "SELECT pg_advisory_lock(hashtextextended($1,0))",[key]
    );
    acquired=true;
    return Object.freeze({ key,client,release });
  } catch (error) {
    await release().catch(() => undefined);
    throw error;
  }
}

export async function withOwnerAskAdmissionLease<T>(
  pool:Pool,input:RunOwnershipInput,
  use:(lease:OwnerAskAdmissionLease)=>Promise<T>
):Promise<T> {
  const key=ownerAskAdmissionKey(input);
  const current=ownerAskAdmissionScope.getStore();
  if (current !== undefined) {
    if (current.lease.key !== key) {
      throw new TypedDomainError(
        "OWNER_ASK_ADMISSION_SCOPE_EXPANSION_FORBIDDEN",
        "A nested ask admission lease cannot change owner scope"
      );
    }
    return use(current.lease);
  }
  const lease=await acquireOwnerAskAdmissionLease(pool,input);
  try {
    return await ownerAskAdmissionScope.run(
      Object.freeze({ lease }),() => use(lease)
    );
  } finally {
    await lease.release();
  }
}

export interface DiscoveredPanelMember {
  readonly provider_ref: string;
  readonly maker: string;
  readonly model_id: string;
  readonly probe_evidence_ref: string;
  readonly probed_at: string;
}

export interface ProviderProbeRecord {
  readonly probeEvidenceRef: string;
  readonly providerRef: string;
  readonly maker: string;
  readonly state: "HEALTHY" | "ABSENT";
  readonly modelId: string | null;
  readonly failureCode: string | null;
  readonly probedAt: Date;
}

export class ProviderProbeRepository {
  constructor(private readonly pool: Pool) {}

  async record(input: ProviderProbeRecord): Promise<void> {
    await this.pool.query(
      `SELECT core.record_provider_probe($1,$2,$3,$4,$5,$6,$7)`,
      [input.probeEvidenceRef, input.providerRef, input.maker, input.state,
        input.modelId, input.failureCode, input.probedAt]
    );
  }

  async readLatest(providerRefs: readonly string[]): Promise<readonly ProviderProbeRecord[]> {
    if (providerRefs.length === 0) return Object.freeze([]);
    const result = await this.pool.query<{
      probe_id: string;
      provider_ref: string;
      maker: string;
      state: "HEALTHY" | "ABSENT";
      model_id: string | null;
      failure_code: string | null;
      probed_at: Date;
    }>(
      `SELECT probe_id,provider_ref,maker,state,model_id,failure_code,probed_at
       FROM core.latest_provider_probes($1::text[])
       ORDER BY provider_ref`,
      [providerRefs]
    );
    return Object.freeze(result.rows.map((row) => Object.freeze({
      probeEvidenceRef: row.probe_id,
      providerRef: row.provider_ref,
      maker: row.maker,
      state: row.state,
      modelId: row.model_id,
      failureCode: row.failure_code,
      probedAt: row.probed_at
    })));
  }
}

export interface CurrentRunState {
  readonly phase: "EMPIRICAL" | "VALUE";
  readonly envelopeState: "WITHIN" | "ENRICHMENT_SKIPPED" | "EXHAUSTED";
  readonly envelopeConsumed: number;
  readonly activations: readonly {
    readonly batteryRowId: string;
    readonly state: ActivationState;
    readonly atSeq: number;
  }[];
}

export interface RunLoadingProjection {
  readonly runRef: string;
  readonly questionLine: string;
  readonly state: "QUEUED" | "WAITING" | "CLAIMED" | "RUNNING" | "HOLDING" | "SETTLED" | "FAILED";
  readonly terminalReason: string | null;
  readonly holdUntil: Date | null;
  /**
   * The question's language (migration 0072's argument_language_tag and
   * _name), read for the verdict story's fixed text (spec 2026-09-26 §14.3);
   * null on a database without those columns.
   */
  readonly argumentLanguage: Readonly<{ tag: string; name: string }> | null;
}

/**
 * The COOLDOWN-shaped lifecycle value: a leg that was attempted, held and
 * eventually halted. Every field here is a MEASUREMENT of that attempt.
 */
export interface RunCooldownLifecycleValue {
  readonly state: "COOLDOWN_HOLD" | "COOLDOWN_RETRY" | "MAKER_POSITION_HALTED" | "EXPANSION_HALTED" | "REVIEW_HALTED";
  readonly call_site_key: string;
  readonly parent_node_ref: string | null;
  readonly hold_ms: number;
  readonly hold_until: string | null;
  readonly attempts_spent: number;
  readonly transport_outcome: "TIMED_OUT" | "FAILED";
  readonly planned_leg_count: number;
}

/**
 * T9 / J24 / J26(c) — a sealed synthesis role whose provider is not
 * claim-eligible. This is a REFUSAL, not an attempt: nothing was held, nothing
 * was spent, no transport was touched. It gets its own shape rather than
 * borrowing the cooldown one, because writing `hold_ms: 0`,
 * `attempts_spent: 0`, `planned_leg_count: 0` would state three measurements
 * that were never taken, and a reader sees zeros as measurements. Same standard
 * as J15 ADDENDUM-2's false freeze marks: a record may not state a quantity it
 * did not measure.
 */
export interface RunSynthesisRoleRefusalValue {
  readonly state: "SYNTHESIS_ROLE_PROVIDER_ABSENT";
  /** `<ROLE>:<sealed provider ref>` — the role that could not be resolved. */
  readonly call_site_key: string;
  /** The sealed role ref, named on its own so a reader need not parse the key. */
  readonly role_ref: string;
  readonly role: "SYNTHESIZER" | "EVALUATOR";
  /** Why the provider was not claim-eligible, or null when it was never probed. */
  readonly absent_failure_code: string | null;
}

export type RunLifecycleEventValue = RunCooldownLifecycleValue | RunSynthesisRoleRefusalValue;

/**
 * Model scorecard A16 (owner ruling R4): a seat moved to its other member. Kept
 * OUT of `RunLifecycleEventValue` on purpose — that union is the set of shapes
 * 0069 admits for a content-encrypted run, and this one is not among them (see
 * `RunRepository.recordBackupSwitchEvent`). This is the OWNER/ADMIN side of the
 * disclosure: it names routes, keys and causes, which the answer's own
 * BACKUP-MODEL-USED record may not (A16c, controller carry 15).
 */
export interface RunBackupSwitchLifecycleValue {
  readonly state: "BACKUP_MODEL_ENGAGED";
  readonly role: string;
  /** The seat index the assignment PINNED. */
  readonly seat_index: number;
  readonly from_provider_ref: string;
  readonly to_provider_ref: string;
  /**
   * TRANSPORT_FAILURE / USAGE_CAP: during a call (R4). CONTENT_REFUSED: during a
   * root position's call, its answer refused after every repair (R22, owner ruling
   * 2026-10-29). ABSENT_AT_CLAIM: the main
   * was not claim-eligible, so its runner-up sits in the seat. SPENT_ON_EARLIER_PASS:
   * a resumed pass found the planned member's key at this site already at its
   * allowance (A16c, carry 8c) — the ledger rows under `call_site_key` say why.
   */
  readonly cause: "TRANSPORT_FAILURE" | "USAGE_CAP" | "CONTENT_REFUSED" | "ABSENT_AT_CLAIM" | "SPENT_ON_EARLIER_PASS";
  /** The planned member's key at the site; null for a switch made at claim. */
  readonly call_site_key: string | null;
}

/**
 * Model scorecard A16c (controller carry 8d): every seat the assignment pinned
 * for a multi-seat role was absent at claim, so the DEBATERS sit in that role
 * (today's rule, A15d's `fallbackRoles`). Not a per-seat switch — the planned
 * seats and the debaters need not pair up — so it has its own shape.
 */
export interface RunRoleFallbackLifecycleValue {
  readonly state: "ROLE_FELL_BACK_TO_DEBATERS";
  readonly role: "SUPPORT_ATTACK" | "JUDGE" | "REVIEWER";
  /** Every route the role's pinned seats named (mains, then their runner-ups, seat by seat). */
  readonly from_provider_refs: readonly string[];
  /** Every route now sitting in the role (the debaters' members, seat by seat). */
  readonly to_provider_refs: readonly string[];
  readonly cause: "ABSENT_AT_CLAIM";
}

export interface CompletionActivationResolution {
  readonly batteryRowId: string;
  readonly state: Exclude<ActivationState, "WAIT">;
  readonly predicateInputs: Readonly<Record<string, unknown>>;
  readonly skipEvidence: Readonly<Record<string, unknown>> | null;
}

export class RunRepository {
  constructor(
    private readonly pool: Pool,
    private readonly provisionPool: Pool = pool
  ) {}

  async countCooldownHolds(runId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM core.run_progress_event
       WHERE run_id=$1 AND kind='node.retrying'
         AND value_json->>'state'='COOLDOWN_HOLD'`,
      [runId]
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async recordRunLifecycleEvent(input: {
    readonly runId: string;
    readonly kind: "node.retrying" | "ledger.could_not_do";
    readonly value: RunLifecycleEventValue;
  }): Promise<void> {
    await withWriteTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
         VALUES ($1,$2,$3,$4::jsonb)`,
        [input.runId, await allocateSequence(client), input.kind, JSON.stringify(input.value)]
      );
    });
  }

  /**
   * Model scorecard A16 — the lifecycle event for a backup switch, or for a
   * role that fell back to the debaters, on the `ledger.could_not_do` stream the UI
   * already reads. WITHHELD — never refused — for a content-encrypted run:
   * 0069's `core.progress_value_is_code_shaped` admits a closed set of value
   * shapes there and may never be redefined, so a new shape would turn a
   * disclosure into a crashed run. Every run discloses the switch on its answer
   * through the BACKUP-MODEL-USED records.
   *
   * A16c (controller carry 8: one disclosure per real switch; fix rounds 1
   * and 2) — an event this run already holds is not written twice
   * (`ALREADY_RECORDED`):
   *  · a BACKUP_MODEL_ENGAGED switch is the same switch when it matches on
   *    run, role, seat_index, call_site_key (null-safe; null for a switch made
   *    at claim), from_provider_ref and to_provider_ref — every field but
   *    `cause`, which alone is ignored. So a seat switched at claim is told
   *    once however many passes re-make the claim, and an outage switch whose
   *    pass died while the runner-up's first call was in flight — told as
   *    TRANSPORT_FAILURE — is not told again when the next pass hands the same
   *    key over, between the same two routes, as SPENT_ON_EARLIER_PASS. The
   *    routes are part of the match because a key names a member SLOT, and
   *    across a claim-shape flip (a role that fell back to the debaters on one
   *    pass and not the next) the same slot and key can hold other routes: that
   *    is a different switch, and it is recorded.
   *  · a ROLE_FELL_BACK_TO_DEBATERS event is the same event when its whole
   *    value is equal.
   */
  async recordBackupSwitchEvent(input: {
    readonly runId: string;
    readonly value: RunBackupSwitchLifecycleValue | RunRoleFallbackLifecycleValue;
  }): Promise<"RECORDED" | "ALREADY_RECORDED" | "WITHHELD_ENCRYPTED_RUN"> {
    return withWriteTransaction(this.pool, async (client) => {
      const encryption = await client.query<{ encrypted: boolean | null }>(
        "SELECT core.run_uses_content_encryption($1::uuid) AS encrypted",
        [input.runId]
      );
      if (encryption.rows[0]?.encrypted !== false) return "WITHHELD_ENCRYPTED_RUN" as const;
      const value = JSON.stringify(input.value);
      const existing = input.value.state === "BACKUP_MODEL_ENGAGED"
        ? await client.query(
          `SELECT 1 FROM core.run_progress_event
            WHERE run_id=$1 AND kind='ledger.could_not_do'
              AND value_json->>'state'='BACKUP_MODEL_ENGAGED'
              AND value_json->>'role'=$2
              AND value_json->'seat_index'=to_jsonb($3::integer)
              AND value_json->>'call_site_key' IS NOT DISTINCT FROM $4::text
              AND value_json->>'from_provider_ref'=$5
              AND value_json->>'to_provider_ref'=$6`,
          [
            input.runId, input.value.role, input.value.seat_index, input.value.call_site_key,
            input.value.from_provider_ref, input.value.to_provider_ref
          ]
        )
        : await client.query(
          `SELECT 1 FROM core.run_progress_event
            WHERE run_id=$1 AND kind='ledger.could_not_do' AND value_json=$2::jsonb`,
          [input.runId, value]
        );
      if ((existing.rowCount ?? 0) > 0) return "ALREADY_RECORDED" as const;
      await client.query(
        `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
         VALUES ($1,$2,'ledger.could_not_do',$3::jsonb)`,
        [input.runId, await allocateSequence(client), value]
      );
      return "RECORDED" as const;
    });
  }

  /**
   * V-6 (0069). The one prose-bearing progress kind. For an encrypted run the
   * whole gap (gap, why, constructed_prompt, …) is sealed to the event id and
   * the stored value keeps only `gap_ref` beside the JSON sentinel, because
   * serve's investigation-request gate looks the gap up by that ref in SQL.
   * A legacy run keeps the plaintext value. The database refuses anything else.
   */
  async recordInvestigationGapOpened(input: {
    readonly runId: string;
    readonly gap: Readonly<Record<string, unknown>> & { readonly gap_ref: string };
  }): Promise<void> {
    const eventId = randomUUID();
    await withRunContentLease(this.pool, [input.runId], async () => {
      const sealed = await encryptAttestedContentForRun(
        this.pool, input.runId, "core.run_progress_event", eventId, { value: input.gap }
      );
      await withWriteTransaction(this.pool, async (client) => {
        await client.query(
          `INSERT INTO core.run_progress_event (
             event_id, run_id, at_seq, kind, value_json, content_ciphertext, content_attestation
           ) VALUES ($1,$2,$3,'honesty.investigation_gap_opened',$4::jsonb,$5::jsonb,$6)`,
          [
            eventId, input.runId, await allocateSequence(client),
            JSON.stringify(sealed === null
              ? input.gap
              : { gap_ref: input.gap.gap_ref, ...CONTENT_JSON_SENTINEL }),
            sealed === null ? null : JSON.stringify(sealed.envelope),
            sealed?.attestation ?? null
          ]
        );
      });
    });
  }

  async startRun(
    input: StartRunInput,
    admissionClient?: PoolClient
  ): Promise<string> {
    const principal = input.principal;
    const carryOn = principal.kind === "server" ? principal.carryOn : undefined;
    if (principal.kind === "server" && carryOn !== undefined) {
      // 0163 (V4 start step, Task 56a): the debate a carry-on digs is the principal's own encrypted run, read before anything is
      // provisioned, as startReadmittedRun reads the run it re-admits. 0163's prepare checks the rest under the account's lock.
      const parent = UUID_V4.test(carryOn.parentRunId) ? (await this.pool.query<{ asker_id: string; encrypted: boolean }>(
        `SELECT asker_id, content_encryption_version IS NOT DISTINCT FROM 1 AS encrypted
         FROM core.run WHERE run_id = $1`,
        [carryOn.parentRunId]
      )).rows[0] : undefined;
      if (parent === undefined || !parent.encrypted || parent.asker_id !== `owner:${principal.ownerRef}`) {
        throw new TypedDomainError("CARRY_ON_DIG_INVALID", "The debate to dig is not this principal's own encrypted run");
      }
    }
    const identity: RunRowIdentity = principal.kind === "legacy"
      ? Object.freeze({ kind: "plain", askerId: principal.legacyAskerId, sessionId: input.sessionId, callerScope: input.callerScope })
      : Object.freeze({
          kind: "encrypted", ownerRef: principal.ownerRef, callerScope: input.callerScope,
          prepare: async (executor: Pick<Pool, "query"> | PoolClient, runId: string) => {
            if (carryOn !== undefined) {
              // 0163: the key is provisioned from the debate's own binding (its user and identity session, signed out or not), so
              // no live session is needed and the session id is not read. Refused typed, as the re-admission's provision is.
              let rows: ReadonlyArray<{ execution_ref: string | null; user_id: string | null }>;
              try {
                rows = (await executor.query<{ execution_ref: string | null; user_id: string | null }>(
                  "SELECT execution_ref::text AS execution_ref, user_id::text AS user_id FROM core.prepare_carry_on_run_key_provision($1,$2,$3)",
                  [carryOn.parentRunId, runId, carryOn.pathId]
                )).rows;
              } catch (error) {
                const code = error instanceof Error ? error.message : undefined;
                if (code !== undefined && CARRY_ON_DIG_REFUSALS.has(code)) throw new TypedDomainError(code, code);
                throw error;
              }
              const executionRef = rows[0]?.execution_ref ?? "";
              const userId = rows[0]?.user_id ?? "";
              if (!UUID_V4.test(executionRef) || userId.toLowerCase() !== principal.userId.toLowerCase()) {
                throw new TypedDomainError("RUN_OWNER_INVALID", "The carry-on dig's key provision answered no binding of this user");
              }
              return Object.freeze({ executionRef, userId });
            }
            if (!UUID_V4.test(input.sessionId)) {
              throw new TypedDomainError(
                "RUN_OWNER_INVALID",
                "The authenticated session must be an opaque UUID"
              );
            }
            const intent = await executor.query<{ execution_ref: string | null }>(
              "SELECT core.prepare_run_key_provision($1,$2,$3,$4) AS execution_ref",
              [runId,principal.userId,principal.ownerRef,input.sessionId]
            );
            if (!UUID_V4.test(intent.rows[0]?.execution_ref ?? "")) {
              throw new TypedDomainError(
                "RUN_OWNER_INVALID",
                "The authenticated owner mapping is no longer active"
              );
            }
            return Object.freeze({ executionRef: intent.rows[0]!.execution_ref!, userId: principal.userId });
          }
        });
    return this.#insertRun(input, identity, admissionClient);
  }

  /**
   * Side-by-side spec §4, O3 (plan C task C11) — THE NEW RUN OF A RE-ADMISSION. A waiting debate another release
   * admitted is re-admitted under the current release as a NEW run, written exactly as `startRun` writes one (stamped
   * with `input.releaseKey`, the current release), from the plan the API made of the old run's stored ask. Its identity
   * is the old run's: an owner's run calls 0123's core.prepare_readmitted_run_key_provision(old, new) on the
   * content-provision executor (the old run's binding copied — same user and identity session — and the intent marked
   * as this re-admission, so no live session is needed), provisions the new run's key for that user and writes the
   * content re-encrypted under the new run id (core.create_encrypted_run); a legacy asker's run copies the old row's
   * session id, asker id and caller scope into the plain insert. The old row is never touched. 0123 allows one live
   * re-admission per old run: RUN_READMISSION_TAKEN while an earlier one is pending or alive (a FAILED one frees it),
   * RUN_READMISSION_INVALID when the old run no longer waits (or is not the principal's kind of run),
   * RUN_READMISSION_OWNER_GONE when its owner's account is gone or no longer active; all typed, nothing written.
   */
  async startReadmittedRun(input: StartReadmittedRunInput, admissionClient?: PoolClient): Promise<string> {
    const { fromRunId, principal, ...rest } = input;
    const old = (await this.pool.query<{
      asker_id: string; session_id: string; caller_scope: "ASKER" | "OPERATOR"; encrypted: boolean;
    }>(
      `SELECT asker_id, session_id, caller_scope, content_encryption_version IS NOT DISTINCT FROM 1 AS encrypted
       FROM core.run WHERE run_id = $1`,
      [fromRunId]
    )).rows[0];
    const ownRun = old !== undefined && (principal.kind === "legacy"
      ? !old.encrypted && old.asker_id === principal.legacyAskerId
      : old.encrypted && old.asker_id === `owner:${principal.ownerRef}`);
    if (old === undefined || !ownRun) {
      throw new TypedDomainError("RUN_READMISSION_INVALID", "The run to re-admit is not this principal's waiting run");
    }
    const identity: RunRowIdentity = principal.kind === "legacy"
      ? Object.freeze({ kind: "plain", askerId: old.asker_id, sessionId: old.session_id, callerScope: old.caller_scope })
      : Object.freeze({
          kind: "encrypted", ownerRef: principal.ownerRef, callerScope: old.caller_scope,
          prepare: async (executor: Pick<Pool, "query"> | PoolClient, runId: string) => {
            let rows: ReadonlyArray<{ execution_ref: string | null; user_id: string | null }>;
            try {
              rows = (await executor.query<{ execution_ref: string | null; user_id: string | null }>(
                "SELECT execution_ref::text AS execution_ref, user_id::text AS user_id FROM core.prepare_readmitted_run_key_provision($1,$2)",
                [fromRunId, runId]
              )).rows;
            } catch (error) {
              const code = error instanceof Error ? error.message : undefined;
              if (code !== undefined && READMISSION_REFUSALS.has(code)) throw new TypedDomainError(code, code);
              throw error;
            }
            const executionRef = rows[0]?.execution_ref ?? "";
            const userId = rows[0]?.user_id ?? "";
            if (!UUID_V4.test(executionRef) || !UUID_V4.test(userId)) {
              throw new TypedDomainError("RUN_OWNER_INVALID", "The re-admitted run's key provision answered no binding");
            }
            return Object.freeze({ executionRef, userId });
          }
        });
    return this.#insertRun(rest, identity, admissionClient);
  }

  /**
   * Side-by-side C11 review (controller ruling 2026-10-22) — THE RE-ADMISSIONS OF `oldRunId` WHOSE START NEVER
   * COMMITTED: 0123's core.list_unstarted_readmissions (EXECUTE for the API's role), on this repository's runtime pool.
   * Each is a new run with no supersession edge and no work item — an owner's run whose binding names the old run, or
   * a legacy asker's plain copy of it — whose row committed while its START did not, and whose FAILED record never
   * landed. Ask it only under the old run's owner ask-admission lease, where no START of that person is in flight, so
   * every id is such an orphan (the waker records it FAILED, RUN_SETUP_FAILED:READMISSION). Ids only, in id order.
   */
  async listUnstartedReadmissions(oldRunId: string): Promise<readonly string[]> {
    const result = await this.pool.query<{ run_id: string }>(
      "SELECT listed.run_id::text AS run_id FROM core.list_unstarted_readmissions($1::uuid) AS listed(run_id)",
      [oldRunId]
    );
    return Object.freeze(result.rows.map((row) => row.run_id));
  }

  /**
   * One new run row and its opening rows, for `startRun` and `startReadmittedRun` alike: `identity` says whose it is
   * (`RunRowIdentity`); everything else is the run input. Byte for byte what `startRun` always wrote.
   */
  async #insertRun(
    input: Omit<StartRunInput, "principal" | "sessionId" | "callerScope">,
    identity: RunRowIdentity,
    admissionClient?: PoolClient
  ): Promise<string> {
    // Security review F2 (0171): a dig's mark is written by the owner's run creation alone; a legacy asker owns no
    // account to mark it under, so its dig is refused before anything is written (no intent, no key, no row).
    if (input.digRun === true && identity.kind === "plain") {
      throw new TypedDomainError("RUN_DIG_REQUIRES_OWNER", "A dig is started only by an authenticated owner");
    }
    // Side-by-side spec §1: the stamp is checked before anything is written (no intent, no key, no row).
    const releaseKey = input.releaseKey === undefined ? undefined : parseReleaseKey(input.releaseKey).releaseKey;
    if (input.runId !== undefined && !UUID_V4.test(input.runId)) {
      throw new TypedDomainError("RUN_ID_INVALID", "A chosen run id must be a UUID v4");
    }
    const runId = input.runId?.toLowerCase() ?? randomUUID();
    const cipher = contentCipherFor(this.pool);
    let contentKeyProvisioned = false;
    let commitAttempted = false;
    let transactionStarted = false;
    let client: PoolClient | undefined;
    let ownsClient = false;
    const askerId = identity.kind === "encrypted"
      ? `owner:${identity.ownerRef}`
      : identity.askerId;
    if (identity.kind === "plain") {
      if (RAW_USER_ASKER.test(askerId)) {
        throw new TypedDomainError("RUN_OWNER_RAW_ID_FORBIDDEN", "Raw user identifiers cannot enter immutable run rows");
      }
      try {
        normalizeRunOwnership(Object.freeze({ ownerRef: null, legacyAskerId: askerId }));
      } catch {
        throw new TypedDomainError("RUN_LEGACY_ASKER_INVALID", "Legacy runs cannot use a reserved identity scope");
      }
    } else if (!UUID_V4.test(identity.ownerRef)) {
      throw new TypedDomainError("RUN_OWNER_REF_INVALID", "The run scope must carry the authenticated opaque owner reference");
    }
    const planTierColumnApplied = identity.kind === "plain"
      && await planTierColumnIsApplied(this.pool);
    const argumentLanguageColumnsApplied = identity.kind === "plain"
      && await argumentLanguageColumnsAreApplied(this.pool);
    const argumentLanguageTag = input.argumentLanguageTag ?? "und";
    const argumentLanguageName = input.argumentLanguageName ?? "the same language as the question";
    const askContract = input.askContract ?? {};
    let storedQuestionLine = input.questionLine;
    let storedAskContract: Readonly<Record<string, unknown>> = askContract;
    let contentEnvelope: CryptoEnvelope | null = null;
    let contentAttestation: Buffer | null = null;
    let contentAttestationSecret: Buffer | null = null;
    let runExecutionRef = identity.kind === "plain" ? identity.sessionId : "";
    let contentUserId = "";
    try {
      if (identity.kind === "encrypted" && cipher !== undefined) {
        const provisionExecutor=admissionClient ?? this.provisionPool;
        const intent = await identity.prepare(provisionExecutor, runId);
        runExecutionRef = intent.executionRef;
        contentUserId = intent.userId;
        await cipher.provisionRun(runId, {
          userId: contentUserId,
          ownerRef: identity.ownerRef
        });
        contentKeyProvisioned = true;
        const prepared = await cipher.prepareRun(runId);
        try {
          contentEnvelope = prepared.encrypt("core.run", runId, {
            questionLine: input.questionLine,
            askContract
          });
          contentAttestation = prepared.attestEnvelope(
            "core.run",runId,"content_ciphertext",contentEnvelope
          );
          contentAttestationSecret = prepared.databaseAttestationSecret();
        } finally {
          prepared.close();
        }
        storedQuestionLine = CONTENT_CIPHERTEXT_SENTINEL;
        storedAskContract = CONTENT_JSON_SENTINEL;
      }
      if (contentEnvelope !== null) {
        if (identity.kind !== "encrypted") {
          throw new TypedDomainError(
            "RUN_CONTENT_ENCRYPTION_REQUIRED",
            "Encrypted runs require an authenticated owner"
          );
        }
        commitAttempted = true;
        const provisionExecutor=admissionClient ?? this.provisionPool;
        // `releaseKey` is sent only when given, and the capability probe below never strips it (unlike planTier and the
        // argument language): a database without 0123 refuses a stamped document rather than run it unstamped (O1).
        // `digRun` likewise (0171, F2): a database without 0171 refuses a dig's document rather than start it unmarked.
        const created = await provisionExecutor.query<{
          created: boolean;
          plan_tier_supported: boolean;
          argument_language_supported: boolean;
        }>(
          `WITH capability AS (
             SELECT COALESCE(
               pg_get_functiondef(
                 to_regprocedure('core.create_encrypted_run(jsonb,uuid,uuid,jsonb)')
               ) LIKE '%''planTier''%',
               false
             ) AS plan_tier_supported,
             COALESCE(
               pg_get_functiondef(
                 to_regprocedure('core.create_encrypted_run(jsonb,uuid,uuid,jsonb)')
               ) LIKE '%''argumentLanguageTag''%',
               false
             ) AS argument_language_supported
           )
           SELECT core.create_encrypted_run(
             (CASE WHEN capability.plan_tier_supported
                THEN $1::jsonb ELSE $1::jsonb-'planTier' END)
              - CASE WHEN capability.argument_language_supported
                  THEN ARRAY[]::text[]
                  ELSE ARRAY['argumentLanguageTag','argumentLanguageName']::text[] END,
             $2,$3,$4::jsonb
           ) AS created,
           capability.plan_tier_supported,
           capability.argument_language_supported
           FROM capability`,
          [JSON.stringify({
            runId,
            questionLine: storedQuestionLine,
            askerId,
            executionRef: runExecutionRef,
            callerScope: identity.callerScope,
            asOf: input.asOf.toISOString(),
            askerRiskTier: input.askerRiskTier,
            riskTier: input.effectiveRiskTier,
            tierSource: input.tierSource,
            tierProvenanceRef: input.tierProvenanceRef,
            compositionBudgetTier: input.compositionBudgetTier,
            planTier: input.planTier ?? null,
            argumentLanguageTag,
            argumentLanguageName,
            depthParams: input.depthParams,
            discoveredPanel: input.discoveredPanel,
            strangerSampleRate: input.strangerSampleRate,
            envelopeBasis: input.envelopeBasis,
            registerVersion: input.registerVersion,
            batteryVersion: input.batteryVersion,
            askContract: storedAskContract,
            contentCiphertext: contentEnvelope,
            contentAttestation: contentAttestation!.toString("base64"),
            contentAttestationSecret: contentAttestationSecret!.toString("base64"),
            ...(releaseKey === undefined ? {} : { releaseKey }),
            ...(input.digRun === true ? { digRun: true } : {})
          }),contentUserId,identity.ownerRef,
          JSON.stringify(input.batteryRows.map((row)=>({
            batteryRowId:row.batteryRowId,
            predicateRef:row.predicateRef,
            openingState:row.openingState,
            predicateInputs:row.predicateInputs,
            skipEvidence:row.skipEvidence
          })))]
        );
        if (created.rows[0]?.created === true
          && created.rows[0].plan_tier_supported === false
          && input.planTier !== undefined) {
          console.warn(
            "[RUN_PLAN_TIER_DROPPED] core.create_encrypted_run does not accept planTier; run created without plan tier"
          );
        }
        if (created.rows[0]?.created === true
          && created.rows[0].argument_language_supported === false
          && argumentLanguageTag !== "und") {
          console.warn(
            "[RUN_ARGUMENT_LANGUAGE_DROPPED] core.create_encrypted_run does not accept argument language; run created with the fallback directive"
          );
        }
        if (created.rows[0]?.created !== true) {
          commitAttempted = false;
          throw new TypedDomainError(
            "RUN_OWNER_INVALID",
            "The encrypted run intent is no longer active"
          );
        }
        return runId;
      }
      client = admissionClient ?? await this.pool.connect();
      ownsClient = admissionClient === undefined;
      await client.query("BEGIN");
      transactionStarted = true;
      if (identity.kind === "encrypted" && contentEnvelope === null) {
        throw new TypedDomainError(
          "RUN_CONTENT_ENCRYPTION_REQUIRED",
          "Server-owned runs require the encrypted content capability"
        );
      }
      const createdAtSeq = await allocateSequence(client);
      const baseRunValues = [
        runId, storedQuestionLine, askerId, runExecutionRef, identity.callerScope, input.asOf,
        input.askerRiskTier, input.effectiveRiskTier, input.tierSource, input.tierProvenanceRef,
        input.compositionBudgetTier,
        ...(planTierColumnApplied ? [input.planTier ?? null] : []),
        ...(argumentLanguageColumnsApplied ? [argumentLanguageTag, argumentLanguageName] : []),
        JSON.stringify(input.depthParams),
        JSON.stringify(input.discoveredPanel), input.strangerSampleRate,
        JSON.stringify(input.envelopeBasis), input.registerVersion,
        input.batteryVersion, JSON.stringify(storedAskContract), createdAtSeq,
        ...(releaseKey === undefined ? [] : [releaseKey])
      ];
      const planTierBindOffset = planTierColumnApplied ? 1 : 0;
      const argumentLanguageBindOffset = argumentLanguageColumnsApplied ? 2 : 0;
      const bindOffset = planTierBindOffset + argumentLanguageBindOffset;
      await client.query(
        `INSERT INTO core.run (
          run_id, question_line, asker_id, session_id, caller_scope, as_of,
          asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
          composition_budget_tier${planTierColumnApplied ? ", plan_tier" : ""}${argumentLanguageColumnsApplied ? ", argument_language_tag, argument_language_name" : ""},
          depth_params, agent_count, discovered_panel,
          stranger_sample_rate, envelope_basis, register_version,
          battery_version, ask_contract, created_at_seq${releaseKey === undefined ? "" : ", release_key"}
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11${planTierColumnApplied ? ", $12" : ""}${argumentLanguageColumnsApplied ? `, $${12 + planTierBindOffset}, $${13 + planTierBindOffset}` : ""},
          $${12 + bindOffset}::jsonb,
          jsonb_array_length($${13 + bindOffset}::jsonb),
          $${13 + bindOffset}::jsonb, $${14 + bindOffset},
          $${15 + bindOffset}::jsonb, $${16 + bindOffset},
          $${17 + bindOffset}, $${18 + bindOffset}::jsonb, $${19 + bindOffset}${releaseKey === undefined ? "" : `, $${20 + bindOffset}`}
        )`,
        baseRunValues
      );
      await client.query(
        `INSERT INTO core.question_liveness_event (run_id, kind, occurred_at, at_seq)
         VALUES ($1,'QUERY',clock_timestamp(),$2)`,
        [runId, await allocateSequence(client)]
      );

      for (const [kind, value] of [
        ["PHASE", "EMPIRICAL"],
        ["ENVELOPE_STATE", "WITHIN"],
        ["ENVELOPE_CONSUMED", 0]
      ] as const) {
        await client.query(
          `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
           VALUES ($1, $2, $3, $4::jsonb)`,
          [runId, await allocateSequence(client), kind, JSON.stringify(value)]
        );
      }

      for (const row of input.batteryRows) {
        await client.query(
          `INSERT INTO core.run_row_activation (run_id, battery_row_id, predicate_ref)
           VALUES ($1, $2, $3)`,
          [runId, row.batteryRowId, row.predicateRef]
        );
        await client.query(
          `INSERT INTO core.run_row_activation_event (
            run_id, battery_row_id, at_seq, state, predicate_inputs, skip_evidence
          ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
          [
            runId, row.batteryRowId, await allocateSequence(client), row.openingState,
            JSON.stringify(row.predicateInputs),
            row.skipEvidence === null ? null : JSON.stringify(row.skipEvidence)
          ]
        );
      }
      commitAttempted = true;
      await client.query("COMMIT");
      transactionStarted = false;
      return runId;
    } catch (error) {
      // F-DIAG-ROLLBACK-COLLAPSE. Three distinguishable failures used to throw one
      // code with one message and nothing to tell them apart: a COMMIT whose
      // outcome is unknown, a failed ROLLBACK, and a failed external content-key
      // destroy. Each now carries a bounded category as the thrown error's
      // `cause` — a literal declared right here, never the caught cause, which
      // stays discarded exactly as before. The public code and the message are
      // unchanged, byte for byte, because both are the outward classification
      // (tests/integration/s6-content-encryption-database.test.ts asserts them).
      const ROLLBACK_FAILURE_CATEGORIES = {
        commitAmbiguous: "COMMIT_OUTCOME_AMBIGUOUS",
        rollbackFailed: "ROLLBACK_FAILED",
        contentKeyDestroyFailed: "CONTENT_KEY_DESTROY_FAILED",
        bothFailed: "ROLLBACK_AND_CONTENT_KEY_DESTROY_FAILED"
      } as const;
      const incomplete = (
        category: (typeof ROLLBACK_FAILURE_CATEGORIES)[keyof typeof ROLLBACK_FAILURE_CATEGORIES]
      ): TypedDomainError => {
        const failure = new TypedDomainError(
          "RUN_CONTENT_ROLLBACK_INCOMPLETE",
          "Run rollback or external content-key cleanup did not complete"
        );
        failure.cause = category;
        return failure;
      };
      if (commitAttempted) {
        throw incomplete(ROLLBACK_FAILURE_CATEGORIES.commitAmbiguous);
      }
      let rollbackFailed = false;
      let contentKeyDestroyFailed = false;
      if (client !== undefined && transactionStarted) {
        try {
          await client.query("ROLLBACK");
        } catch {
          rollbackFailed = true;
        }
      }
      if (contentKeyProvisioned) {
        try {
          await cipher!.destroyRunKey(runId);
        } catch {
          contentKeyDestroyFailed = true;
        }
      }
      if (rollbackFailed || contentKeyDestroyFailed) {
        throw incomplete(
          rollbackFailed && contentKeyDestroyFailed
            ? ROLLBACK_FAILURE_CATEGORIES.bothFailed
            : rollbackFailed
              ? ROLLBACK_FAILURE_CATEGORIES.rollbackFailed
              : ROLLBACK_FAILURE_CATEGORIES.contentKeyDestroyFailed
        );
      }
      throw error;
    } finally {
      contentAttestation?.fill(0);
      contentAttestationSecret?.fill(0);
      if (ownsClient) client?.release();
    }
  }

  async readLoadingProjection(runId: string, ownership: RunOwnershipInput): Promise<RunLoadingProjection | null> {
    const access = normalizeRunOwnership(ownership);
    const encryptionSchemaApplied = await contentEncryptionSchemaIsApplied(this.pool);
    const contentCiphertextProjection = encryptionSchemaApplied
      ? ", run.content_encryption_version, run.content_ciphertext"
      : "";
    // The question's language is operational metadata, not private content:
    // it is plaintext, kept after erasure, and read outside the content lease.
    const argumentLanguageProjection = await argumentLanguageColumnsAreApplied(this.pool)
      ? ", run.argument_language_tag, run.argument_language_name"
      : "";
    // Budget spec §2.7: a run with a wait row, no start row and no job yet is
    // WAITING, not QUEUED — it has no job for anyone to claim until the waker.
    const waitingProjection = await runWaitingLineIsApplied(this.pool)
      ? `WHEN count(work.work_item_id) = 0 AND EXISTS (
             SELECT 1 FROM core.run_wait AS wait
             WHERE wait.run_id = run.run_id
               AND NOT EXISTS (SELECT 1 FROM core.run_wait_start AS started WHERE started.run_id = wait.run_id)
           ) THEN 'WAITING'`
      : "";
    const result = await this.pool.query<{
      run_id: string;
      question_line: string;
      content_encryption_version?: number | null;
      content_ciphertext?: CryptoEnvelope | null;
      argument_language_tag?: string;
      argument_language_name?: string;
      state: RunLoadingProjection["state"];
      terminal_reason: string | null;
      hold_until: Date | null;
    }>(
      `SELECT run.run_id, run.question_line${contentCiphertextProjection}${argumentLanguageProjection},
         CASE
           ${waitingProjection}
           WHEN count(work.work_item_id) = 0 THEN 'QUEUED'
           WHEN bool_or(work.state = 'FAILED') THEN 'FAILED'
           WHEN bool_or(work.state = 'CLAIMED') AND COALESCE((
             SELECT event.value_json->>'state' = 'COOLDOWN_HOLD'
               AND (event.value_json->>'hold_until')::timestamptz > clock_timestamp()
             FROM core.run_progress_event AS event
             WHERE event.run_id=run.run_id AND event.kind='node.retrying'
             ORDER BY event.at_seq DESC LIMIT 1
           ), false) THEN 'HOLDING'
           WHEN bool_or(work.state = 'CLAIMED') THEN 'RUNNING'
           WHEN bool_or(work.state = 'READY') THEN 'QUEUED'
           ELSE 'SETTLED'
         END AS state,
         (array_agg(work.terminal_reason ORDER BY work.created_at_seq DESC)
           FILTER (WHERE work.state = 'FAILED'))[1] AS terminal_reason,
         (SELECT CASE WHEN event.value_json->>'state' = 'COOLDOWN_HOLD'
                           AND (event.value_json->>'hold_until')::timestamptz > clock_timestamp()
                      THEN (event.value_json->>'hold_until')::timestamptz ELSE NULL END
          FROM core.run_progress_event AS event
          WHERE event.run_id=run.run_id AND event.kind='node.retrying'
          ORDER BY event.at_seq DESC LIMIT 1) AS hold_until
       FROM core.run AS run
       LEFT JOIN core.work_item AS work ON work.run_id = run.run_id
       WHERE run.run_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3)
       GROUP BY run.run_id, run.question_line${contentCiphertextProjection}${argumentLanguageProjection}`,
      [runId, access.ownerRef, access.legacyAskerId]
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return withRunContentLease(this.pool,[row.run_id],async () => {
    if (row.content_encryption_version === 1 && contentCipherFor(this.pool) === undefined) {
      throw new TypedDomainError(
        "CONTENT_CIPHER_UNAVAILABLE",
        "Encrypted content cannot be read without the external key store"
      );
    }
    const content = await decryptContentForRun<{ questionLine: string }>(
      this.pool, row.run_id, "core.run", row.run_id, row.content_ciphertext ?? null,
      { questionLine: row.question_line }
    );
    return Object.freeze({
      runRef: row.run_id,
      questionLine: content.questionLine,
      state: row.state,
      terminalReason: row.terminal_reason,
      holdUntil: row.hold_until,
      argumentLanguage: row.argument_language_tag === undefined || row.argument_language_name === undefined
        ? null
        : Object.freeze({ tag: row.argument_language_tag, name: row.argument_language_name })
    });
    });
  }

  async readCurrentState(runId: string): Promise<CurrentRunState> {
    const progress = await this.pool.query<{ kind: string; value_json: unknown }>(
      `SELECT DISTINCT ON (kind) kind, value_json
       FROM core.run_progress_event WHERE run_id = $1
       ORDER BY kind, at_seq DESC`,
      [runId]
    );
    const values = new Map(progress.rows.map((row) => [row.kind, row.value_json]));
    if (!["PHASE", "ENVELOPE_STATE", "ENVELOPE_CONSUMED"].every((kind) => values.has(kind))) {
      throw new TypedDomainError("EMPTY_EVENT_STREAM", `Run ${runId} has no complete initial progress stream`);
    }
    const activations = await this.pool.query<{ battery_row_id: string; state: ActivationState; at_seq: string }>(
      `SELECT DISTINCT ON (battery_row_id) battery_row_id, state, at_seq
       FROM core.run_row_activation_event WHERE run_id = $1
       ORDER BY battery_row_id, at_seq DESC`,
      [runId]
    );
    const expected = await this.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM core.run_row_activation WHERE run_id = $1",
      [runId]
    );
    if (activations.rows.length !== Number(expected.rows[0]?.count ?? -1)) {
      throw new TypedDomainError("EMPTY_EVENT_STREAM", `Run ${runId} has an activation row without an event`);
    }
    return {
      phase: values.get("PHASE") as CurrentRunState["phase"],
      envelopeState: values.get("ENVELOPE_STATE") as CurrentRunState["envelopeState"],
      envelopeConsumed: values.get("ENVELOPE_CONSUMED") as number,
      activations: activations.rows.map((row) => ({
        batteryRowId: row.battery_row_id,
        state: row.state,
        atSeq: Number(row.at_seq)
      }))
    };
  }

  async drainWaitsForCompletion(
    runId: string,
    resolutions: readonly CompletionActivationResolution[]
  ): Promise<number> {
    return withWriteTransaction(this.pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`run-terminal:${runId}`]);
      const waiting = await client.query<{ battery_row_id: string; predicate_ref: string }>(
        `SELECT latest.battery_row_id, activation.predicate_ref
         FROM (
           SELECT DISTINCT ON (battery_row_id) battery_row_id, state
           FROM core.run_row_activation_event
           WHERE run_id=$1
           ORDER BY battery_row_id, at_seq DESC
         ) AS latest
         JOIN core.run_row_activation AS activation
           ON activation.run_id=$1 AND activation.battery_row_id=latest.battery_row_id
         WHERE latest.state='WAIT'
         ORDER BY latest.battery_row_id`,
        [runId]
      );
      const byRow = new Map(resolutions.map((resolution) => [resolution.batteryRowId, resolution]));
      if (byRow.size !== resolutions.length || waiting.rows.some((row) => !byRow.has(row.battery_row_id))) {
        throw new TypedDomainError(
          "WAIT_RESOLUTION_INCOMPLETE",
          "Run completion requires one explicit evaluated transition for every latest WAIT"
        );
      }
      const unexpected = resolutions.find((resolution) => !waiting.rows.some((row) => row.battery_row_id === resolution.batteryRowId));
      if (unexpected !== undefined) {
        throw new TypedDomainError("WAIT_RESOLUTION_NOT_CURRENT", `${unexpected.batteryRowId} is not currently waiting`);
      }
      for (const row of waiting.rows) {
        const resolution = byRow.get(row.battery_row_id)!;
        await client.query(
          `INSERT INTO core.run_row_activation_event (
             run_id, battery_row_id, at_seq, state, predicate_inputs, skip_evidence
           ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb)`,
          [
            runId,
            row.battery_row_id,
            await allocateSequence(client),
            resolution.state,
            JSON.stringify(resolution.predicateInputs),
            resolution.skipEvidence === null ? null : JSON.stringify(resolution.skipEvidence)
          ]
        );
      }
      return waiting.rows.length;
    });
  }

  async readFrozenHead(runId: string): Promise<{
    readonly runId: string;
    readonly questionLine: string;
    /** The BCP-47 tag detected from the question ("und" when not confident, or before migration 0072). */
    readonly argumentLanguageTag: string;
    readonly argumentLanguageName: string;
    readonly agentCount: number;
    readonly discoveredPanel: readonly DiscoveredPanelMember[];
    readonly depthParams: Readonly<Record<string, unknown>>;
    readonly compositionBudgetTier: CompositionBudgetTier;
    readonly strangerSampleRate: number;
    readonly envelopeBasis: Readonly<Record<string, unknown>>;
    /**
     * Side-by-side spec §13 (S6): the settings version the run was admitted under (`core.run.register_version`,
     * insert-only). The runner checks it against the version it resolved before the claim (RUN_SETTINGS_VERSION_DRIFT).
     */
    readonly registerVersion: number;
  }> {
    return withRunContentLease(this.pool,[runId],async () => {
    const encryptionSchemaApplied = await contentEncryptionSchemaIsApplied(this.pool);
    const contentCiphertextProjection = encryptionSchemaApplied
      ? ", content_encryption_version, content_ciphertext"
      : "";
    const argumentLanguageApplied = await argumentLanguageColumnsAreApplied(this.pool);
    const argumentLanguageProjection = argumentLanguageApplied ? ", argument_language_tag, argument_language_name" : "";
    const result = await this.pool.query<{
      run_id: string;
      question_line: string;
      argument_language_tag?: string;
      argument_language_name?: string;
      content_encryption_version?: number | null;
      content_ciphertext?: CryptoEnvelope | null;
      agent_count: number;
      discovered_panel: DiscoveredPanelMember[];
      depth_params: Readonly<Record<string, unknown>>;
      composition_budget_tier: CompositionBudgetTier;
      stranger_sample_rate: number;
      envelope_basis: Readonly<Record<string, unknown>>;
      register_version: number;
    }>(
      // The bigint version is cast by the database (an out-of-range one refuses), never coerced in JavaScript.
      `SELECT run_id, question_line${contentCiphertextProjection}${argumentLanguageProjection},
              agent_count, discovered_panel, depth_params,
              composition_budget_tier, stranger_sample_rate, envelope_basis,
              register_version::integer AS register_version
       FROM core.run WHERE run_id = $1`,
      [runId]
    );
    const row = result.rows[0];
    if (row === undefined) throw new TypedDomainError("RUN_NOT_FOUND", `Run ${runId} does not exist`);
    if (row.content_encryption_version === 1 && contentCipherFor(this.pool) === undefined) {
      throw new TypedDomainError(
        "CONTENT_CIPHER_UNAVAILABLE",
        "Encrypted content cannot be read without the external key store"
      );
    }
    const content = await decryptContentForRun<{ questionLine: string }>(
      this.pool, row.run_id, "core.run", row.run_id, row.content_ciphertext ?? null,
      { questionLine: row.question_line }
    );
    return {
      runId: row.run_id,
      questionLine: content.questionLine,
      argumentLanguageTag: row.argument_language_tag ?? "und",
      argumentLanguageName: row.argument_language_name ?? "the same language as the question",
      agentCount: Number(row.agent_count),
      discoveredPanel: Object.freeze(row.discovered_panel.map((member) => Object.freeze({ ...member }))),
      depthParams: Object.freeze({ ...row.depth_params }),
      compositionBudgetTier: row.composition_budget_tier,
      strangerSampleRate: Number(row.stranger_sample_rate),
      envelopeBasis: Object.freeze({ ...row.envelope_basis }),
      registerVersion: row.register_version
    };
    });
  }

  /**
   * Side-by-side spec §13 (S6, D2): the settings version a run was admitted under, by run id — no content, no lease
   * (`core.run.register_version` is insert-only). The runner's `claimNext` path reads it right after its claim, since it
   * cannot know its run before. RUN_NOT_FOUND when there is no such run.
   */
  async readRunRegisterVersion(runId: string): Promise<number> {
    const result = await this.pool.query<{ register_version: number }>(
      // The bigint version is cast by the database (an out-of-range one refuses), never coerced in JavaScript.
      "SELECT register_version::integer AS register_version FROM core.run WHERE run_id = $1",
      [runId]
    );
    const row = result.rows[0];
    if (row === undefined) throw new TypedDomainError("RUN_NOT_FOUND", `Run ${runId} does not exist`);
    return row.register_version;
  }

  /**
   * Side-by-side spec §4, O3 (plan C task C10): the run's ask as it was stored (`StoredAsk`), null when no such run.
   * Like `readFrozenHead`, under the run's content lease, and the question and contract are decrypted from the run's
   * envelope (an encrypted run with no cipher configured refuses CONTENT_CIPHER_UNAVAILABLE); a run written in the
   * clear is read as stored. It reads 0123's release stamp, so it is for a database at 0123 or later. The run's
   * existence is read first: the lease itself refuses an id with no run (PRIVATE_CONTENT_ERASED), which is not "none".
   */
  async readStoredAsk(runId: string): Promise<StoredAsk | null> {
    const exists = await this.pool.query("SELECT 1 FROM core.run WHERE run_id = $1", [runId]);
    if (exists.rowCount === 0) return null;
    return withRunContentLease(this.pool, [runId], async () => {
      const result = await this.pool.query<{
        run_id: string;
        release_key: string;
        register_version: number;
        question_line: string;
        ask_contract: Record<string, unknown>;
        asker_id: string;
        session_id: string;
        caller_scope: "ASKER" | "OPERATOR";
        as_of: Date;
        asker_risk_tier: RiskTier;
        tier_source: TierSource;
        tier_provenance_ref: string;
        composition_budget_tier: CompositionBudgetTier;
        plan_tier: "free" | "premium" | null;
        depth_params: Record<string, unknown>;
        argument_language_tag: string;
        argument_language_name: string;
        content_encryption_version: number | null;
        content_ciphertext: CryptoEnvelope | null;
      }>(
        // The bigint version is cast by the database (an out-of-range one refuses), never coerced in JavaScript.
        `SELECT run_id, release_key, register_version::integer AS register_version, question_line, ask_contract,
                asker_id, session_id, caller_scope, as_of, asker_risk_tier, tier_source, tier_provenance_ref,
                composition_budget_tier, plan_tier, depth_params, argument_language_tag, argument_language_name,
                content_encryption_version, content_ciphertext
         FROM core.run WHERE run_id = $1`,
        [runId]
      );
      const row = result.rows[0];
      if (row === undefined) return null;
      if (row.content_encryption_version === 1 && contentCipherFor(this.pool) === undefined) {
        throw new TypedDomainError(
          "CONTENT_CIPHER_UNAVAILABLE",
          "Encrypted content cannot be read without the external key store"
        );
      }
      const content = await decryptContentForRun<{ questionLine: string; askContract: Record<string, unknown> }>(
        this.pool, row.run_id, "core.run", row.run_id, row.content_ciphertext,
        { questionLine: row.question_line, askContract: row.ask_contract }
      );
      return Object.freeze({
        runId: row.run_id,
        releaseKey: row.release_key,
        registerVersion: row.register_version,
        questionLine: content.questionLine,
        askContract: Object.freeze({ ...content.askContract }),
        askerId: row.asker_id,
        sessionId: row.session_id,
        callerScope: row.caller_scope,
        asOf: row.as_of,
        askerRiskTier: row.asker_risk_tier,
        tierSource: row.tier_source,
        tierProvenanceRef: row.tier_provenance_ref,
        compositionBudgetTier: row.composition_budget_tier,
        planTier: row.plan_tier,
        depthParams: Object.freeze({ ...row.depth_params }),
        argumentLanguageTag: row.argument_language_tag,
        argumentLanguageName: row.argument_language_name,
        contentEncrypted: row.content_ciphertext !== null
      });
    });
  }
}

export type { Pool } from "pg";
export type { CryptoEnvelope, PreparedRunContentCipher } from "@debateai/crypto";
export {
  auditEvent,
  channelBinding,
  identity,
  identitySession,
  identityUser,
  mfaFactor,
  staffWebAuthnMetadata,
  STAFF_WEBAUTHN_SCHEMA_MANIFEST,
  recoveryCode
} from "./schema.js";

export {
  PostgresIdentityRepository,
  type AuthSourceContext,
  type PendingAccountInput,
  type RegistrationAgeCheck,
  type PendingAccountResult,
  type RecoveryCodeRecord,
  type ResendPreparation,
  type TotpEnrollmentRecord
} from "./identity.js";
export {
  AcceptanceRepository,
  type AcceptanceInput,
  type AcceptanceKind,
  type AcceptanceSurface,
  type ItalyApprovalAcceptanceRow,
  type SignUpAcceptanceRow
} from "./legal-acceptance.js";
export * from "./obs-schema.js";
export { BillingJobQueries, type DueStatusRead, type StatusReadCursor, type StatusReadSchedule } from "./billing-jobs.js";
export {
  accountRecoveryChannelRefsAad,
  PostgresRecoveryStartRepository
} from "./recovery.js";
export {
  AUTHENTICATION_RISK_SIGNAL_KINDS,
  authenticationRiskSignalAad,
  evaluateAuthenticationRiskSignals,
  PostgresAuthenticationRiskSignalRepository,
  type AuthenticationRiskSignalContext,
  type AuthenticationRiskSignalKind,
  type AuthenticationRiskSummary,
  type DecryptedAuthenticationRiskSignal
} from "./auth-risk.js";

export { PostgresStaffIndependentReadinessPublisher, type StaffIndependentReadinessPublisher, PostgresStaffAlertRepository, type StaffClaimKeyState, type StaffAlertClaim, type StaffAlertFailureCode, type StaffAlertKeyMapping, type StaffAlertKeyMappings, type StaffAlertReadinessBinding, type StaffAlertRepository, type StaffAlertPurpose, PostgresStaffRepository, type StaffRepository, type StaffAlertIntent, type StaffInvitationDeliveryIntent, type StaffMutation, type InvitationAcceptCommand, type StaffWebAuthnRepository, type StaffOrdinarySession, type StaffEnrollmentIntent, type StaffEnrollmentIntentBinding, type StaffEnrollmentIntentFactory, type StaffCeremonyRead, type StaffCeremonyScope, type StaffCeremonyContext, type StaffCeremonyPurpose, type StaffCeremonyChallenge, type StaffCredentialTransport, type StaffOwnedCredential, type StaffAssertionCompletion, type StaffCeremonyBegin } from "./staff-access.js";

export { PostgresOwnerCommandRepository, OwnerCommandAlertKeyMappings, type OwnerCommandRepository, type OwnerCommandInput, type OwnerCommandPurpose, type OwnerPredecessor, type OwnerRecoveryProofBinding, type OwnerRecoveryRotation, type PreparedOwnerCommand, type StoredOwnerPossessionReceipt, type OwnerCommitInput, type OwnerAlertMetadata } from './owner-recovery.js';

export { PostgresStaffPrerequisiteProducer, type StaffPrerequisiteProducer, type StaffPrerequisiteInput, type StaffManagementRepository, type StaffProjectionRead, type StaffEnrollmentRecord, type StaffTeamPageRecord, type StaffAuditPageRecord, type StaffTargetInvitationChannels, type StaffTargetInvitationChannelInput } from "./staff-access.js";

export { PostgresInternalAllowanceRepository, type InternalAllowancePort, type InternalAllowanceCommandState, type InternalAllowanceConfigureCommand, type InternalAllowanceRevokeCommand, type SelectedInternalAllowancePolicy } from "./internal-allowance.js";

export {PostgresAccountProfileRepository, type ProfileSession, type PhoneProfileRecord} from "./account-profile.js";
export {PostgresRecoveryEmailRepository, type RecoveryEmailRecord} from "./recovery-email.js";
export * from './consumer-auth.js';

export type { TotpEnrollmentAuthority, SecureTotpEnrollment, TotpEnrollmentLookup } from "./consumer-auth.js";

export * from "./consumer-security.js";

export * from "./consumer-recovery.js";
export * from "./onboarding-evidence.js";

export {PostgresConsumerSecurityNoticeRepository,type ConsumerSecurityNotice,type ConsumerSecurityNoticeClaim} from "./consumer-security-mail.js";
export { PostgresEmailSignInRepository, PostgresEmailSignInMailRepository, type EmailCodeChallenge, type EmailCodeRequestResult, type EmailCodeLoginResult, type EmailCodeState, type EmailCodeSessionMaterial, type EmailSignInMailClaim, type EmailConfirmAuthorization, type EmailConfirmRequestResult, type EmailConfirmResult } from "./email-sign-in-code.js";
export { PostgresRememberedDeviceRepository, type RememberDeviceResult, type RememberedDeviceLoginResult, type ForgetRememberedDevicesReason } from "./remembered-device.js";
// 0157: the statements of reasons repository.
export * from "./moderation-statement.js";
export * from './social-identity.js';
