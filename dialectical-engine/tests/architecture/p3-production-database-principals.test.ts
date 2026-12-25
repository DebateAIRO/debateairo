import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

type ConnectionPurpose = Readonly<{
  component: string;
  sourceFile?: string;
  environmentKey: string | null;
  purpose: string;
  binding: "WIRED" | "WIRED_WHEN_ENABLED" | "DEVELOPMENT_ONLY"
    | "DEVELOPMENT_ONLY_UNBOUND" | "REQUIRED_NOT_WIRED"
    | "EXTERNAL_COMPONENT" | "JIT_HUMAN" | "CLOSED_JIT";
  condition?: string;
  unboundReason?: string;
}>;

type Principal = Readonly<{
  id: string;
  roleName: string;
  kind: "PERSISTENT_MIGRATION_OWNER" | "SERVICE" | "HUMAN_READ_ONLY"
    | "HUMAN_EXECUTE_ONLY" | "JIT_RECOVERY";
  database: "debateai" | "hatchet";
  login: boolean;
  inherit: boolean;
  superuser: boolean;
  createDatabase: boolean;
  createRole: boolean;
  replication: boolean;
  bypassRls: boolean;
  credentialLifecycle?: "EPHEMERAL_JIT";
  directMemberships: readonly string[];
  effectiveMemberships: readonly string[];
  forbiddenMemberships: readonly string[];
  ownsDatabases: readonly string[];
  ownsSchemas: readonly string[];
  connectionPurposes: readonly ConnectionPurpose[];
}>;

type Manifest = Readonly<{
  format: string;
  status: string;
  provisioner: Readonly<{
    command: string;
    source: string;
    cliSource: string;
    runbook: string;
    input: "STDIN_EXACT_JSON_AND_PRIVATE_FILE_ARG";
    managedPrincipalIds: readonly string[];
  }>;
  retiredCapabilityRoles: readonly Readonly<{roleName:string;login:false;inherit:false;directMemberships:readonly string[];status:string;reason:string}>[];
  principalProvisioning: readonly Readonly<{
    principalId: string;
    state: "SPECIFIED_NOT_PROVISIONED" | "MIGRATION_PROVISIONED_UNMANAGED_CREDENTIAL"
      | "EXTERNAL_COMPONENT";
    source: string | null;
  }>[];
  capabilityRoles: readonly Readonly<{
    roleName: string;
    login: false;
    inherit: boolean;
    directMemberships: readonly string[];
  }>[];
  ownershipRoles: readonly Readonly<{
    roleName: string;
    login: false;
    inherit: boolean;
    directMemberships: readonly string[];
    ownsSchemas: readonly string[];
    ownsRelations: readonly string[];
    ownsFunctions: readonly string[];
  }>[];
  principals: readonly Principal[];
  developmentOnlyPrincipalBindings: readonly (ConnectionPurpose & Readonly<{
    roleName: string;
    capabilityRole: string;
    provisioner: string;
  }>)[];
  unboundConnectionPurposes: readonly ConnectionPurpose[];
  membershipGrants: readonly Readonly<{
    memberRole: string;
    grantedRole: string;
    adminOption: false;
    inheritOption: true;
    setOption: true;
  }>[];
  credentialRequirements: readonly Readonly<{
    principalId: string;
    credentialId: string;
    lifecycle: "EPHEMERAL_JIT" | "ROTATED_SERVICE" | "JIT_SHORT_LIVED"
      | "MIGRATION_MINTED_UNMANAGED" | "EXTERNAL_COMPONENT";
    currentProvisioner?: string;
    ownerTicket: "P3-02";
  }>[];
  privilegeDisclosures: readonly Readonly<{
    roleName: string;
    source: string;
    grants: readonly string[];
  }>[];
  /**
   * The security review (migration 0171): a grant a later step takes back, by the step that takes it, in the same words as
   * a disclosure. The disclosure of the step that granted it stays as that step granted it; its own contract test pins it.
   */
  privilegeRevocations: readonly Readonly<{
    roleName: string;
    source: string;
    revokes: readonly string[];
  }>[];
  deploymentObligations: readonly Readonly<{
    id: string;
    ownerTicket: "P3-02";
    requiredEvidence: string;
  }>[];
  invariants: readonly string[];
}>;

const manifestPath =
  "docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json";

const capabilityRoles = [
  "debateai_authorization_runtime",
  // Go-live row 41 (migration 0093): billing's privileges, held by api-runtime alone.
  "debateai_billing_runtime",
  "debateai_content_provision",
  "debateai_data_export_worker",
  "debateai_erasure_runtime",
  "debateai_evaluator_api",
  "debateai_evaluator_reader",
  "debateai_evaluator_worker",
  "debateai_publication_cleanup",
  "debateai_replay",
  // Row-level security S01 (migration 0126, DECISIONS D29, D47): the NOLOGIN NOINHERIT marker role that the
  // rls_all_accounts policy names; held by the API system logins, the runner and the liveness sweep, never by T1.
  "debateai_rls_all_accounts",
  "debateai_runtime",
  "debateai_settlement_watch",
  "debateai_staff_recovery",
  "debateai_support",
  "debateai_support_config_operator"
] as const;

const ownershipRoles = [
  "debateai_evaluator_ddl",
  // V-29: owns obs.postgres_capacity(...), the observation agent's statistics window.
  "debateai_obs_stats_owner",
  "debateai_obs_view_owner",
  "debateai_password_recovery_owner",
  "debateai_register_publication_owner",
  "debateai_staff_security_owner"
] as const;

// Exact external104-106 SQL is retained for the installed preview lineage.
// These NOLOGIN recovery owners/runtimes are outside the historical P3-01
// provisioner inventory; the preview overlay/launcher handoff remains separate.
const externalRecoveryRoles = [
  "debateai_backup_email_owner", "debateai_backup_email_runtime",
  "debateai_mfa_recovery_owner", "debateai_mfa_recovery_runtime",
  "debateai_password_reset_owner", "debateai_password_reset_runtime"
] as const;

// The auth DB batch step (design note 2026-10-09 item 4): the password-less staff readiness writer. A LOGIN admitted
// only on the private preview, by peer authentication on its local socket from the dedicated no-login OS user
// debateai-readiness (deploy/preview-lifecycle/v1/README.md step 7); production's pg_hba names it nowhere. So it is
// not a SCRAM principal of the P3-01 provisioner manifest.
const peerReadinessRoles = ["debateai_staff_readiness_writer"] as const;

// Side-by-side releases (migration 0123 §3, spec 2026-10-21 §4, §6): the release table's NOLOGIN NOINHERIT function owner
// and its writers' NOLOGIN NOINHERIT operator group. Phase 1 provisions no login in either (the preview runs the writers
// as postgres through root), so neither is yet a P3-01 provisioner role; the public server's operator login (Phase 3)
// brings them into the manifest.
const sideBySideReleaseRoles = ["debateai_release_operator", "debateai_release_owner"] as const;

// Row-level security S01 (SPEC R15, DECISIONS D47 (3)): the roles of the rls_all_accounts policy (migration 0126)
// that neither list above governs. Every principal that does not hold one forbids it, so the policy's role is in
// the forbiddenMemberships of api-runtime and api-authorization. They stay outside ownershipRoles (whose owned
// objects the provisioner checks) and keep externalRecoveryRoles' and sideBySideReleaseRoles' meaning.
const rlsCrossAccountGovernedRoles = [
  "debateai_backup_email_owner",
  "debateai_mfa_recovery_owner",
  "debateai_password_reset_owner",
  "debateai_release_owner"
] as const;

// V-29 removed the one exception (the observation agent's pg_monitor login): no
// principal may hold any predefined pg_* role.
function exactForbidden(effectiveMemberships: readonly string[]): readonly string[] {
  const governedRoles: string[] = [...capabilityRoles, ...ownershipRoles, ...rlsCrossAccountGovernedRoles];
  return governedRoles
    .filter((role) => !effectiveMemberships.includes(role))
    .concat("debateai_prod_*", "pg_*")
    .sort();
}

function connectionShape(connection: ConnectionPurpose) {
  return {
    component: connection.component,
    environmentKey: connection.environmentKey,
    purpose: connection.purpose,
    binding: connection.binding,
    ...(connection.condition === undefined ? {} : { condition: connection.condition })
  };
}

describe("P3-01 production database-principal manifest", () => {
  it("defines the exact capability, ownership, service, and connection-purpose inventory", async () => {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;

    expect(manifest.format).toBe("debateai.production-database-principals.v4");
    expect(manifest.status).toBe("MIXED_PROVISIONING_STATE");
    expect(manifest.capabilityRoles.map(({ roleName }) => roleName)).toEqual(capabilityRoles);
    expect(manifest.capabilityRoles.every(({ login }) => login === false)).toBe(true);
    expect(manifest.capabilityRoles.map(({ roleName, inherit, directMemberships }) => ({
      roleName, inherit,
      directMemberships
    }))).toEqual([
      { roleName: "debateai_authorization_runtime", inherit: true, directMemberships: ["debateai_runtime"] },
      { roleName: "debateai_billing_runtime", inherit: true, directMemberships: ["debateai_runtime"] },
      { roleName: "debateai_content_provision", inherit: false, directMemberships: [] },
      { roleName: "debateai_data_export_worker", inherit: false, directMemberships: [] },
      { roleName: "debateai_erasure_runtime", inherit: false, directMemberships: [] },
      { roleName: "debateai_evaluator_api", inherit: true, directMemberships: [] },
      { roleName: "debateai_evaluator_reader", inherit: true, directMemberships: [] },
      { roleName: "debateai_evaluator_worker", inherit: true, directMemberships: [] },
      { roleName: "debateai_publication_cleanup", inherit: false, directMemberships: [] },
      { roleName: "debateai_replay", inherit: true, directMemberships: [] },
      { roleName: "debateai_rls_all_accounts", inherit: false, directMemberships: [] },
      { roleName: "debateai_runtime", inherit: true, directMemberships: [] },
      { roleName: "debateai_settlement_watch", inherit: true, directMemberships: [] },
      { roleName: "debateai_staff_recovery", inherit: false, directMemberships: [] },
      { roleName: "debateai_support", inherit: false, directMemberships: [] },
      { roleName: "debateai_support_config_operator", inherit: false, directMemberships: [] }
    ]);
    expect(manifest.ownershipRoles).toEqual([
      {
        roleName: "debateai_evaluator_ddl",
        login: false,
        inherit: true,
        directMemberships: [],
        ownsSchemas: ["evaluator"],
        ownsRelations: [],
        ownsFunctions: []
      },
      {
        roleName: "debateai_obs_stats_owner",
        login: false,
        inherit: false,
        directMemberships: ["pg_read_all_stats"],
        ownsSchemas: [],
        ownsRelations: [],
        ownsFunctions: ["obs.postgres_capacity(double precision,double precision)"]
      },
      {
        roleName: "debateai_obs_view_owner",
        login: false,
        inherit: false,
        directMemberships: [],
        ownsSchemas: [],
        ownsRelations: ["obs.run_correlation_v"],
        ownsFunctions: []
      },
      {
        roleName: "debateai_register_publication_owner",
        login: false,
        inherit: false,
        directMemberships: [],
        ownsSchemas: [],
        ownsRelations: [],
        ownsFunctions: []
      }
       ,{ roleName: "debateai_staff_security_owner", login: false, inherit: false, directMemberships: [], ownsSchemas: ["staff"],
        ownsRelations: ['staff.independent_alert_readiness','staff.alert_operation_readiness','staff.alert_dispatch_state','staff.owner_lineage','staff.owner_recovery_generation','staff.owner_recovery_operation', 'staff.funding_policy_selection', 'staff.publication_review_event', 'billing.internal_grant', 'billing.internal_grant_event','billing.internal_provider_admission','staff.threat_report','staff.threat_report_event','staff.threat_report_alert','identity.ask_clarify_reservation'],
        ownsFunctions: ['staff.require_alert_readiness_jit','staff.publish_independent_alert_readiness','staff.revoke_independent_alert_readiness','staff.read_independent_alert_readiness','staff.authorize_alert_operation','staff.require_alert_operation','staff.guard_alert_audit_insert','staff.guard_alert_outbox_insert','staff.guard_alert_commit','staff.read_alert_user_mapping','staff.read_alert_key_mapping','staff.claim_alert_delivery','staff.settle_alert_delivery','staff.read_alert_delivery_status','staff.require_owner_recovery_jit','staff.owner_recovery_commit_guard','staff.owner_command_prepare_commit_guard','staff.prepare_owner_command','staff.install_owner_recovery_generation','staff.owner_command_json','staff.require_owner_predecessor','staff.prepare_owner_command_v2','staff.read_owner_command','staff.read_owner_receipts','staff.read_owner_alert_metadata','staff.authorize_owner_alert_operation','staff.owner_recovery_request','staff.read_committed_owner_operation','staff.commit_owner_command','staff.recheck_owner_commit','staff.erase_subject_mapping','staff.require_http_authority','staff.http_delivery_state','staff.read_enrollment','staff.read_team_page','staff.read_audit_page','staff.list_publication_reviews','staff.open_publication_review','staff.record_publication_review_copy','staff.decide_publication_review','staff.read_invitation_proof','staff.read_issued_invitation','staff.read_mutation_target','staff.read_target_invitation_channel','staff.read_owner_recovery_installation', 'billing.guard_internal_grant_projection', 'staff.erase_internal_grant_mapping', 'staff.read_internal_funding_policy', 'staff.effective_capabilities', 'staff.read_self_allowance_command', 'staff.internal_allowance_body', 'staff.assert_internal_allowance_binding', 'staff.configure_internal_allowance', 'staff.revoke_internal_allowance', 'billing.guard_internal_grant_commit', 'billing.internal_grant_json', 'billing.read_internal_allowance', 'billing.read_internal_allowance_for_run', 'billing.guard_internal_charge_scope', 'billing.record_internal_charge_scope', 'billing.read_run_funding_basis','billing.read_internal_grant_spent','billing.read_internal_grant_commitments','billing.reserve_internal_provider_call','billing.settle_internal_provider_call','billing.read_internal_run_state','ledger.record_language_check_spend','ledger.record_question_check_spend','identity.record_ask_clarify_charge','identity.read_ask_clarify_spent','identity.record_pre_start_charge','identity.read_pre_start_spent','identity.record_pre_start_try_charge','identity.link_pre_start_try','identity.read_run_quota_used','identity.record_ask_clarify_try_charge','identity.link_before_start_calls','identity.before_start_calls','identity.read_before_start_spent','identity.read_before_start_given_back','staff.read_team_before_start_given_back','identity.read_run_quota_used_v2','ledger.set_aside_finishes','ledger.read_set_aside_finishes','identity.link_before_start_calls_v2','identity.before_start_calls_v2','identity.read_before_start_spent_v2','identity.read_before_start_given_back_v2','identity.read_run_quota_used_v3','staff.keep_threat_report','staff.list_threat_reports','staff.count_unread_threat_reports','staff.read_threat_report','staff.decide_threat_report','staff.erase_due_threat_reports','staff.hold_threat_report_email','staff.claim_threat_report_alerts','staff.complete_threat_report_alert','identity.read_data_export_threat_reports','identity.reserve_ask_clarify_charge','identity.delete_ask_clarify_reservations_due'] },
      {"roleName":"debateai_password_recovery_owner","login":false,"inherit":false,"directMemberships":[],"ownsSchemas":[],"ownsRelations":["identity.password_recovery_control","identity.password_recovery_staged_code","identity.password_recovery_retry_lock","identity.password_recovery_source_window","identity.password_recovery_notice","identity.password_recovery_feed"],"ownsFunctions":["identity.password_recovery_rules","identity.password_recovery_eligible","identity.password_recovery_audit","identity.password_recovery_notice_event","identity.password_recovery_close","identity.password_recovery_current","identity.password_recovery_prepare","identity.password_recovery_start","identity.password_recovery_exchange","identity.password_recovery_read","identity.password_recovery_read_code","identity.password_recovery_accept_code","identity.password_recovery_stage_factor","identity.password_recovery_verify_factor","identity.password_recovery_stage_codes","identity.password_recovery_ack_code","identity.password_recovery_complete","identity.password_recovery_cancel","identity.expire_password_recovery","identity.password_recovery_started_scope","identity.password_recovery_admit","identity.password_recovery_failure","identity.password_recovery_cancel_session","identity.password_recovery_read_feed","identity.password_recovery_cancel_own","identity.password_recovery_claim_notice","identity.password_recovery_finish_notice"]}
    ]);

    expect(manifest.principals.map(({ id, roleName, kind }) => ({ id, roleName, kind })))
      .toEqual([
        { id: "migration-admin", roleName: "debateai_prod_migrator", kind: "PERSISTENT_MIGRATION_OWNER" },
        { id: "api-runtime", roleName: "debateai_prod_api_runtime", kind: "SERVICE" },
        { id: "api-content-provision", roleName: "debateai_prod_api_content_provision", kind: "SERVICE" },
        { id: "api-erasure", roleName: "debateai_prod_api_erasure", kind: "SERVICE" },
        { id: "api-authorization", roleName: "debateai_prod_api_authorization", kind: "SERVICE" },
        { id: "api-publication-cleanup", roleName: "debateai_prod_api_publication_cleanup", kind: "SERVICE" },
        { id: "api-support", roleName: "debateai_prod_api_support", kind: "SERVICE" },
        { id: "api-data-export", roleName: "debateai_prod_api_data_export", kind: "SERVICE" },
        // Row-level security S01 (DECISIONS D29): the API process's cross-account logins, outside any request.
        { id: "api-system", roleName: "debateai_prod_api_system", kind: "SERVICE" },
        { id: "api-authorization-system", roleName: "debateai_prod_api_authorization_system", kind: "SERVICE" },
        { id: "runner-runtime", roleName: "debateai_prod_runner_runtime", kind: "SERVICE" },
        { id: "scheduler-replay", roleName: "debateai_prod_scheduler_replay", kind: "SERVICE" },
        { id: "scheduler-liveness", roleName: "debateai_prod_scheduler_liveness", kind: "SERVICE" },
        { id: "scheduler-settlement", roleName: "debateai_prod_scheduler_settlement", kind: "SERVICE" },
        { id: "evaluator-worker", roleName: "debateai_prod_evaluator_worker", kind: "SERVICE" },
        { id: "evaluator-api", roleName: "debateai_prod_evaluator_api", kind: "SERVICE" },
        { id: "evaluator-reader", roleName: "debateai_prod_evaluator_reader", kind: "SERVICE" },
        { id: "obs-writer", roleName: "debateai_obs_writer", kind: "SERVICE" },
        { id: "obs-listener", roleName: "debateai_obs_listener", kind: "SERVICE" },
        { id: "obs-watchdog", roleName: "debateai_obs_watchdog", kind: "SERVICE" },
        { id: "obs-human", roleName: "debateai_obs_human", kind: "HUMAN_READ_ONLY" },
        {
          id: "observation-agent",
          roleName: "debateai_observation_agent",
          kind: "SERVICE"
        },
        // DL7-F9 (migration 0071): the principal `oactl thresholds apply` writes as, so the
        // daemon's own principal no longer holds INSERT on the policy that rules it.
        {
          id: "observation-threshold-operator",
          roleName: "debateai_observation_threshold_operator",
          kind: "SERVICE"
        },
        {
          id: "support-config-operator",
          roleName: "debateai_prod_support_config_operator",
          kind: "HUMAN_EXECUTE_ONLY"
        },
        { id: "staff-recovery", roleName: "debateai_prod_staff_recovery", kind: "JIT_RECOVERY" },
        { id: "hatchet", roleName: "debateai_prod_hatchet", kind: "SERVICE" }
      ]);
    expect(manifest.principalProvisioning.map(({ principalId, state, source }) => ({
      principalId, state, source
    }))).toEqual(manifest.principals.map(({ id }) => ({
      principalId: id,
      state: id === "observation-agent" || id === "observation-threshold-operator"
        || id.startsWith("obs-")
        ? "MIGRATION_PROVISIONED_UNMANAGED_CREDENTIAL"
        : id === "staff-recovery" ? "CLOSED_MIGRATION_PROVISIONED" : id === "hatchet" ? "EXTERNAL_COMPONENT" : "SPECIFIED_NOT_PROVISIONED",
      source: id === "observation-agent"
        ? "migrations/0057_observation_foundation.sql"
        : id === "observation-threshold-operator"
          ? "migrations/0071_observation_threshold_operator.sql"
        : id.startsWith("obs-") ? "migrations/0034_obs_foundation.sql"
        : id === "staff-recovery" ? "migrations/0085_staff_access_foundation.sql" : id === "hatchet" ? "compose.dev.yaml" : null
    })));
    expect(manifest.principals.map(({
      id, database, inherit, directMemberships, effectiveMemberships
    }) => ({ id, database, inherit, directMemberships, effectiveMemberships })))
      .toEqual([
        { id: "migration-admin", database: "debateai", inherit: true, directMemberships: [], effectiveMemberships: [] },
        { id: "api-runtime", database: "debateai", inherit: true, directMemberships: ["debateai_billing_runtime"], effectiveMemberships: ["debateai_billing_runtime", "debateai_runtime"] },
        { id: "api-content-provision", database: "debateai", inherit: true, directMemberships: ["debateai_content_provision"], effectiveMemberships: ["debateai_content_provision"] },
        { id: "api-erasure", database: "debateai", inherit: true, directMemberships: ["debateai_erasure_runtime"], effectiveMemberships: ["debateai_erasure_runtime"] },
        { id: "api-authorization", database: "debateai", inherit: true, directMemberships: ["debateai_authorization_runtime"], effectiveMemberships: ["debateai_authorization_runtime", "debateai_runtime"] },
        { id: "api-publication-cleanup", database: "debateai", inherit: true, directMemberships: ["debateai_publication_cleanup"], effectiveMemberships: ["debateai_publication_cleanup"] },
        { id: "api-support", database: "debateai", inherit: true, directMemberships: ["debateai_support"], effectiveMemberships: ["debateai_support"] },
        { id: "api-data-export", database: "debateai", inherit: true, directMemberships: ["debateai_data_export_worker"], effectiveMemberships: ["debateai_data_export_worker"] },
        { id: "api-system", database: "debateai", inherit: true, directMemberships: ["debateai_billing_runtime", "debateai_rls_all_accounts"], effectiveMemberships: ["debateai_billing_runtime", "debateai_rls_all_accounts", "debateai_runtime"] },
        { id: "api-authorization-system", database: "debateai", inherit: true, directMemberships: ["debateai_authorization_runtime", "debateai_rls_all_accounts"], effectiveMemberships: ["debateai_authorization_runtime", "debateai_rls_all_accounts", "debateai_runtime"] },
        { id: "runner-runtime", database: "debateai", inherit: true, directMemberships: ["debateai_rls_all_accounts", "debateai_runtime"], effectiveMemberships: ["debateai_rls_all_accounts", "debateai_runtime"] },
        { id: "scheduler-replay", database: "debateai", inherit: true, directMemberships: ["debateai_replay"], effectiveMemberships: ["debateai_replay"] },
        { id: "scheduler-liveness", database: "debateai", inherit: true, directMemberships: ["debateai_rls_all_accounts", "debateai_runtime"], effectiveMemberships: ["debateai_rls_all_accounts", "debateai_runtime"] },
        { id: "scheduler-settlement", database: "debateai", inherit: true, directMemberships: ["debateai_settlement_watch"], effectiveMemberships: ["debateai_settlement_watch"] },
        { id: "evaluator-worker", database: "debateai", inherit: true, directMemberships: ["debateai_evaluator_worker"], effectiveMemberships: ["debateai_evaluator_worker"] },
        { id: "evaluator-api", database: "debateai", inherit: true, directMemberships: ["debateai_evaluator_api"], effectiveMemberships: ["debateai_evaluator_api"] },
        { id: "evaluator-reader", database: "debateai", inherit: true, directMemberships: ["debateai_evaluator_reader"], effectiveMemberships: ["debateai_evaluator_reader"] },
        { id: "obs-writer", database: "debateai", inherit: false, directMemberships: [], effectiveMemberships: [] },
        { id: "obs-listener", database: "debateai", inherit: false, directMemberships: [], effectiveMemberships: [] },
        { id: "obs-watchdog", database: "debateai", inherit: false, directMemberships: [], effectiveMemberships: [] },
        { id: "obs-human", database: "debateai", inherit: false, directMemberships: [], effectiveMemberships: [] },
        { id: "observation-agent", database: "debateai", inherit: false, directMemberships: [], effectiveMemberships: [] },
        { id: "observation-threshold-operator", database: "debateai", inherit: false, directMemberships: [], effectiveMemberships: [] },
        { id: "support-config-operator", database: "debateai", inherit: true, directMemberships: ["debateai_support_config_operator"], effectiveMemberships: ["debateai_support_config_operator"] },
        { id: "staff-recovery", database: "debateai", inherit: true, directMemberships: ["debateai_staff_recovery"], effectiveMemberships: ["debateai_staff_recovery"] },
        { id: "hatchet", database: "hatchet", inherit: true, directMemberships: [], effectiveMemberships: [] }
      ]);

    expect(new Set(manifest.principals.map(({ roleName }) => roleName)).size)
      .toBe(manifest.principals.length);
    for (const principal of manifest.principals) {
      expect(principal.login).toBe(true);
      expect(principal.replication).toBe(false);
      expect(principal.bypassRls).toBe(false);
      if (principal.kind === "PERSISTENT_MIGRATION_OWNER") {
        expect(principal).toMatchObject({
          credentialLifecycle: "EPHEMERAL_JIT",
          inherit: true,
          superuser: true,
          createDatabase: true,
          createRole: true,
          directMemberships: [],
          effectiveMemberships: [],
          ownsDatabases: ["debateai"],
          ownsSchemas: [
            "audit_crypto_internal", "billing", "cleaned_version", "core", "debate_deletion", "dig_check", "erasure_cleaned_version", "erasure_dig_rule", "erasure_digs", "erasure_held_copy", "erasure_publish_request", "erasure_reconcile", "evidence", "held_copy", "identity",
            "ledger", "legal", "memory", "obs", "observation", "register", "rls", "scorecard", "serve", "support", "support_chat"
          ]
        });
        expect(principal.connectionPurposes).toEqual([
          {
            component: "apps/runner:migrate-cli",
            sourceFile: "apps/runner/src/migrate-cli.ts",
            environmentKey: "MIGRATION_DATABASE_URL",
            purpose: "MIGRATIONS_AND_ROLE_BOOTSTRAP",
            binding: "WIRED"
          },
          {
            component: "apps/runner:dev-database-principals-cli",
            sourceFile: "apps/runner/src/dev-database-principals-cli.ts",
            environmentKey: "MIGRATION_DATABASE_URL",
            purpose: "DEVELOPMENT_PRINCIPAL_PROVISIONING",
            binding: "DEVELOPMENT_ONLY",
            condition: "package script dev:auth:provision-principals"
          },
          {
            component: "apps/runner:dev-deployment-register-cli",
            sourceFile: "apps/runner/src/dev-deployment-register-cli.ts",
            environmentKey: "MIGRATION_DATABASE_URL",
            purpose: "DEVELOPMENT_REGISTER_SEED",
            binding: "DEVELOPMENT_ONLY",
            condition: "package script dev:auth:seed-register"
          },
          // SYNC3: dev's `dev:auth:publish-provider-set` (debate tiers) is a new
          // migrator-principal seam, development only, like the seeder above.
          {
            component: "apps/runner:dev-provider-set-publish-cli",
            sourceFile: "apps/runner/src/dev-provider-set-publish-cli.ts",
            environmentKey: "MIGRATION_DATABASE_URL",
            purpose: "DEVELOPMENT_PROVIDER_SET_PUBLICATION",
            binding: "DEVELOPMENT_ONLY",
            condition: "package script dev:auth:publish-provider-set"
          },
          {
            component: "apps/runner:production-database-principals-cli",
            sourceFile: "apps/runner/src/production-database-principals-cli.ts",
            environmentKey: "MIGRATION_DATABASE_URL",
            purpose: "PRODUCTION_PRINCIPAL_PROVISIONING",
            binding: "WIRED",
            condition: "package script db:provision-principals"
          }
          // The direct-key publishing kit's two commands (hosted:publish-provider-set and register:publish-hosted)
          // connected as the migrator too; they are removed, and with them their two connection purposes.
        ]);
        continue;
      }
      expect(principal.superuser).toBe(false);
      expect(principal.createDatabase).toBe(false);
      expect(principal.createRole).toBe(false);
      expect(principal.ownsSchemas).toEqual([]);
      expect(principal.forbiddenMemberships)
        .toEqual(exactForbidden(principal.effectiveMemberships));
      if (principal.id === "hatchet") {
        expect(principal.ownsDatabases).toEqual(["hatchet"]);
      } else {
        expect(principal.ownsDatabases).toEqual([]);
      }
    }

    const allConnectionPurposes = [
      ...manifest.principals.flatMap(({ connectionPurposes }) => connectionPurposes),
      ...manifest.developmentOnlyPrincipalBindings,
      ...manifest.unboundConnectionPurposes
    ];
    expect(allConnectionPurposes.map(connectionShape)
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))))
      .toEqual([
        { component: "apps/runner:migrate-cli", environmentKey: "MIGRATION_DATABASE_URL", purpose: "MIGRATIONS_AND_ROLE_BOOTSTRAP", binding: "WIRED" },
        { component: "apps/runner:dev-database-principals-cli", environmentKey: "MIGRATION_DATABASE_URL", purpose: "DEVELOPMENT_PRINCIPAL_PROVISIONING", binding: "DEVELOPMENT_ONLY", condition: "package script dev:auth:provision-principals" },
        { component: "apps/runner:dev-deployment-register-cli", environmentKey: "MIGRATION_DATABASE_URL", purpose: "DEVELOPMENT_REGISTER_SEED", binding: "DEVELOPMENT_ONLY", condition: "package script dev:auth:seed-register" },
        { component: "apps/runner:dev-provider-set-publish-cli", environmentKey: "MIGRATION_DATABASE_URL", purpose: "DEVELOPMENT_PROVIDER_SET_PUBLICATION", binding: "DEVELOPMENT_ONLY", condition: "package script dev:auth:publish-provider-set" },
        { component: "apps/runner:production-database-principals-cli", environmentKey: "MIGRATION_DATABASE_URL", purpose: "PRODUCTION_PRINCIPAL_PROVISIONING", binding: "WIRED", condition: "package script db:provision-principals" },
        { component: "apps/api", environmentKey: "DATABASE_URL", purpose: "PRODUCT_RUNTIME", binding: "WIRED" },
        { component: "apps/api", environmentKey: "DATABASE_URL", purpose: "LEGACY_ASK_ADMISSION_POOL", binding: "WIRED" },
        // Row-level security S01 (DECISIONS D29, D50): the API's system pool (every statement outside a request) and the
        // room-decision pool connect as api-system; the authorization pool's system target as api-authorization-system.
        { component: "apps/api", environmentKey: "API_SYSTEM_DATABASE_URL", purpose: "PRODUCT_SYSTEM", binding: "WIRED" },
        { component: "apps/api", environmentKey: "API_SYSTEM_DATABASE_URL", purpose: "ROOM_DECISION_POOL", binding: "WIRED" },
        { component: "apps/api", environmentKey: "API_AUTHORIZATION_SYSTEM_DATABASE_URL", purpose: "AUTHORIZATION_SYSTEM", binding: "WIRED" },
        // Paid plans, Task P14b: the owner's dispute command (`pnpm billing:dispute`)
        // runs as the API, with the API's own EnvironmentFile, under systemd-run,
        // and writes only billing rows that principal already writes
        // (billing.charge_event, billing.subscription_event, billing.entitlement_event);
        // no privilege is added.
        { component: "apps/api:billing-dispute-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_DISPUTE_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:dispute" },
        // Paid plans, Task P14c: the owner's withdrawal command (`pnpm billing:withdraw`)
        // runs as the API, with the API's own EnvironmentFile, under systemd-run,
        // and writes only billing rows that principal already writes
        // (billing.subscription_event, billing.entitlement_event, billing.charge_event,
        // billing.outbox, and billing.withdrawal_owner_settlement, on which 0088 grants
        // SELECT, INSERT; since 0093 each to debateai_billing_runtime); no privilege is added.
        { component: "apps/api:billing-withdraw-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_WITHDRAW_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:withdraw" },
        // N14 (spec §2.12.2): the owner's refund-done command (`pnpm billing:refund-done`) runs as the API, with the
        // API's own EnvironmentFile, under systemd-run, and writes only billing rows that principal already writes
        // (billing.charge_event and billing.outbox, since 0093 granted to debateai_billing_runtime); no privilege is added.
        { component: "apps/api:billing-refund-done-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_REFUND_DONE_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:refund-done" },
        // The owner's order-end command (`pnpm billing:order-end`) runs as the API, with the API's own EnvironmentFile,
        // under systemd-run, and appends only billing.subscription_event rows (ENDED), which that principal already
        // writes; no privilege is added.
        { component: "apps/api:billing-order-end-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_ORDER_END_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:order-end" },
        // Paid plans, Task P16b: the owner's tax summary (`pnpm billing:tax-summary`)
        // runs as the API under systemd-run on a READ-ONLY one-connection pool
        // (billing rows and the register's taxAuthorities row); it writes nothing.
        { component: "apps/api:billing-tax-summary-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_TAX_SUMMARY_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:tax-summary" },
        // Paid plans, Task P16b: the owner's e-Factura status command
        // (`pnpm billing:efactura-status`) runs as the API under systemd-run and
        // appends one billing.invoice_status_event, on which 0086 grants SELECT,
        // INSERT (since 0093 to debateai_billing_runtime); no privilege is added.
        { component: "apps/api:billing-efactura-status-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_EFACTURA_STATUS_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:efactura-status" },
        // Paid plans, Task W12 (P2-I17): the owner's invoice command
        // (`pnpm billing:invoice`) runs as the API under systemd-run and writes
        // only billing rows that principal already writes (billing.invoice_intent,
        // billing.invoice and billing.invoice_status_event, on which 0086 grants
        // SELECT, INSERT, and billing.outbox, on which 0087 grants SELECT, INSERT;
        // since 0093 both to debateai_billing_runtime); no privilege is added.
        { component: "apps/api:billing-invoice-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_INVOICE_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:invoice" },
        // NETOPIA spec 2026-10-05 §2.17.3 (N21): the owner's check command (`pnpm billing:check`) runs as the API under
        // systemd-run on a READ-ONLY one-connection pool and reads only the register's billing rows; it writes nothing.
        { component: "apps/api:billing-check-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_CHECK_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:check" },
        // Side-by-side spec §13 (S14): check-version's API half (`pnpm settings:check-api <v>`) runs as the API, with that
        // release's own api.env, on a two-connection pool, and only reads (the register's rows, the site's money row,
        // billing's register rows); it writes nothing, so no privilege is added.
        { component: "apps/api:settings-check-cli", environmentKey: "DATABASE_URL", purpose: "SETTINGS_CHECK_OPERATOR_COMMAND", binding: "WIRED", condition: "package script settings:check-api" },
        // B1 part 2 (NETOPIA answers 2026-10-21, Q22): the owner's resume command (`pnpm billing:renewal-resume`) runs as
        // the API under systemd-run and appends only billing.charge_event rows (REQUESTED CHARGE_RESUMED), which that
        // principal already writes; no privilege is added.
        { component: "apps/api:billing-renewal-resume-cli", environmentKey: "DATABASE_URL", purpose: "BILLING_RENEWAL_RESUME_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:renewal-resume" },
        // NETOPIA spec 2026-10-05 §2.20.3 (N22): the owner's NETOPIA recording (`pnpm billing:netopia-sandbox`) runs as the
        // API, with the API's own EnvironmentFile, under systemd-run; it inserts only billing.tool_order and reads
        // billing.card_token, card_token_revocation, payment_notice and payment_notice_raw, all granted by 0111 to
        // debateai_billing_runtime; no privilege is added.
        // Row-level security S01 (DECISIONS D48, PLAN S2.7): the recording reads API_SYSTEM_DATABASE_URL from the same file.
        { component: "tools/billing:netopia-sandbox", environmentKey: "API_SYSTEM_DATABASE_URL", purpose: "BILLING_NETOPIA_RECORDING_OPERATOR_COMMAND", binding: "WIRED", condition: "package script billing:netopia-sandbox" },
        { component: "apps/api", environmentKey: "CONTENT_PROVISION_DATABASE_URL", purpose: "CONTENT_PROVISION", binding: "WIRED" },
        { component: "apps/api", environmentKey: "CONTENT_PROVISION_DATABASE_URL", purpose: "SERVER_ASK_ADMISSION_POOL", binding: "WIRED" },
        { component: "apps/api", environmentKey: "DATA_EXPORT_DATABASE_URL", purpose: "DATA_EXPORT_WORKER", binding: "WIRED_WHEN_ENABLED", condition: "DATA_EXPORT_STORE_PATH set" },
        { component: "apps/api", environmentKey: "ERASURE_DATABASE_URL", purpose: "ACCOUNT_AND_PRIVATE_RUN_ERASURE", binding: "WIRED" },
        { component: "apps/api", environmentKey: "AUTHORIZATION_DATABASE_URL", purpose: "STEP_UP_SESSION_ROTATION", binding: "WIRED" },
        { component: "apps/api", environmentKey: "PUBLICATION_CLEANUP_DATABASE_URL", purpose: "PUBLICATION_KEY_CLEANUP", binding: "WIRED_WHEN_ENABLED", condition: "PUBLICATION_ENABLED=true, or CORPUS_KEK_PATH, PUBLICATION_KEY_STORE_PATH and PUBLICATION_CLEANUP_DATABASE_URL all set" },
        { component: "apps/api", environmentKey: "SUPPORT_DATABASE_URL", purpose: "SUPPORT_DATA_PLANE", binding: "WIRED" },
        // V-3. `pnpm exec tsx apps/runner/src/rotate-kek-cli.ts` re-wraps
        // support.session_key and support.case_key under a new master key. It is
        // the same principal as the support data plane because that principal is
        // the only one granted UPDATE on those two columns (0054:884-885).
        { component: "apps/runner", environmentKey: "SUPPORT_DATABASE_URL", purpose: "SUPPORT_KEK_ROTATION", binding: "WIRED" },
        { component: "apps/runner", environmentKey: "DATABASE_URL", purpose: "RUNNER_PRODUCT_RUNTIME", binding: "WIRED" },
        // Engine money rule, Task M5: the operator's read-only disclosure report
        // (`pnpm ops:serve-disclosure`) runs as the runner, with the runner's own
        // EnvironmentFile, and only SELECTs rows that principal already reads and
        // writes (serve.serve_disclosure, serve.synthesis_round, ledger.raw_artifact);
        // no privilege is added.
        { component: "apps/runner:serve-disclosure-cli", environmentKey: "DATABASE_URL", purpose: "SERVE_DISCLOSURE_OPERATOR_REPORT", binding: "WIRED", condition: "package script ops:serve-disclosure" },
        // The owner's cost read-out (`pnpm ops:cost-readout`) runs as the runner, with the runner's own EnvironmentFile,
        // on a read-only connection, and only SELECTs rows that principal already reads and writes (ledger.model_spend,
        // ledger.ledger_entry, ledger.raw_artifact); no privilege is added.
        { component: "apps/runner:cost-readout-cli", environmentKey: "DATABASE_URL", purpose: "COST_READOUT_OPERATOR_REPORT", binding: "WIRED", condition: "package script ops:cost-readout" },
        // The owner's past refusal reasons (`pnpm ops:past-refusal-reasons`) run as the runner, with the runner's own EnvironmentFile,
        // on read-only connections, and only SELECT rows that principal already reads and writes (ledger.ledger_entry,
        // ledger.raw_artifact, core.run, identity."user" for a debate's owner, as the runner's key store does); no privilege is added.
        { component: "apps/runner:past-refusal-reasons-cli", environmentKey: "DATABASE_URL", purpose: "PAST_REFUSAL_REASONS_OPERATOR_REPORT", binding: "WIRED", condition: "package script ops:past-refusal-reasons" },
        // The owner's collided quotes (`pnpm ops:collided-quotes`) run as the runner, with the runner's own EnvironmentFile, on
        // read-only connections, and only call readers that principal already calls (0132's read_web_evidence, 0139's
        // read_web_shown_quotes and read_web_reply_texts, 0159's core.read_start_paths) and SELECT rows it already reads (core.run,
        // core.node, ledger.raw_artifact, identity."user" for a debate's owner, as the runner's key store does); no privilege is added.
        { component: "apps/runner:collided-quotes-cli", environmentKey: "DATABASE_URL", purpose: "COLLIDED_QUOTES_OPERATOR_REPORT", binding: "WIRED", condition: "package script ops:collided-quotes" },
        // Side-by-side spec §13 (S14): check-version's runner half (`pnpm settings:check-runner <v>`) runs as the runner,
        // with that release's own runner.env, on a two-connection pool, and only reads (the register's rows); it writes
        // nothing, so no privilege is added.
        { component: "apps/runner:settings-check-cli", environmentKey: "DATABASE_URL", purpose: "SETTINGS_CHECK_OPERATOR_COMMAND", binding: "WIRED", condition: "package script settings:check-runner" },
        { component: "apps/scheduler:replay-self-test", environmentKey: "REPLAY_SELF_TEST_DATABASE_URL", purpose: "REPLAY_SELF_TEST", binding: "WIRED" },
        { component: "apps/scheduler:liveness", environmentKey: "LIVENESS_DATABASE_URL", purpose: "LIVENESS_SWEEP", binding: "WIRED" },
        { component: "apps/scheduler:settlement", environmentKey: "SETTLEMENT_DATABASE_URL", purpose: "SETTLEMENT_WATCH", binding: "WIRED" },
        { component: "apps/evaluator-worker", environmentKey: "EVALUATOR_WORKER_DATABASE_URL", purpose: "EVALUATOR_COLLECTION", binding: "REQUIRED_NOT_WIRED" },
        { component: "apps/api:evaluator", environmentKey: "EVALUATOR_API_DATABASE_URL", purpose: "EVALUATOR_SELECTION", binding: "REQUIRED_NOT_WIRED" },
        { component: "apps/api:evaluator-dev-menu", environmentKey: "EVALUATOR_DEV_MENU_DATABASE_URL", purpose: "EVALUATOR_DEV_MENU", binding: "DEVELOPMENT_ONLY", condition: "EVALUATOR_DEV_MENU_ENABLED=true AND NODE_ENV=development" },
        { component: "operator:evaluator-reader", environmentKey: "EVALUATOR_READER_DATABASE_URL", purpose: "EVALUATOR_READ_ONLY", binding: "REQUIRED_NOT_WIRED" },
        { component: "obs-capture", environmentKey: "OBS_WRITER_DATABASE_URL", purpose: "OBS_APPEND_ONLY_CAPTURE", binding: "REQUIRED_NOT_WIRED" },
        { component: "obs-listener", environmentKey: "OBS_LISTENER_DATABASE_URL", purpose: "OBS_MACHINE_SAFE_LISTENER", binding: "REQUIRED_NOT_WIRED" },
        { component: "obs-watchdog", environmentKey: "OBS_WATCHDOG_DATABASE_URL", purpose: "OBS_WATCHDOG", binding: "REQUIRED_NOT_WIRED" },
        { component: "human:observability", environmentKey: null, purpose: "JIT_OBSERVABILITY_READ", binding: "JIT_HUMAN" },
        { component: "apps/observation-agent", environmentKey: "OBSERVATION_DATABASE_URL", purpose: "OBSERVATION_AGENT_MONITORING", binding: "WIRED" },
        { component: "operator:oactl-thresholds-apply", environmentKey: null, purpose: "OBSERVATION_THRESHOLD_RATIFICATION", binding: "WIRED" },
        { component: "operator:support-config", environmentKey: null, purpose: "JIT_SUPPORT_CONFIGURATION", binding: "JIT_HUMAN" },
        { component: "operator:support-status", environmentKey: null, purpose: "SUPPORT_STATUS_DATA", binding: "WIRED" },
        { component: "operator:staff-recovery", environmentKey: null, purpose: "JIT_OWNER_COMMAND_PREPARE", binding: "CLOSED_JIT" },
        { component: "operator:staff-independent-alert", environmentKey: null, purpose: "JIT_ALERT_READINESS_PUBLISH_REVOKE", binding: "CLOSED_JIT" },
        { component: "hatchet", environmentKey: "HATCHET_DATABASE_URL", purpose: "HATCHET_INTERNAL_DATABASE", binding: "EXTERNAL_COMPONENT" }
      ].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));
    expect(manifest.developmentOnlyPrincipalBindings).toEqual([{
      component: "apps/api:evaluator-dev-menu",
      sourceFile: "apps/api/src/main.ts",
      roleName: "debateai_dev_evaluator_api",
      capabilityRole: "debateai_evaluator_api",
      environmentKey: "EVALUATOR_DEV_MENU_DATABASE_URL",
      purpose: "EVALUATOR_DEV_MENU",
      binding: "DEVELOPMENT_ONLY",
      condition: "EVALUATOR_DEV_MENU_ENABLED=true AND NODE_ENV=development",
      provisioner: "pnpm dev:auth:provision-principals"
    }]);
    expect(manifest.unboundConnectionPurposes).toEqual([]);

    const declaredMemberships = [
      ...manifest.capabilityRoles.flatMap(({ roleName, directMemberships }) =>
        directMemberships.map((grantedRole) => ({ memberRole: roleName, grantedRole }))),
      ...manifest.principals.flatMap(({ roleName, directMemberships }) =>
        directMemberships.map((grantedRole) => ({ memberRole: roleName, grantedRole })))
    ];
    expect(manifest.membershipGrants.map(({ memberRole, grantedRole }) => ({
      memberRole, grantedRole
    }))).toEqual(declaredMemberships);
    expect(manifest.membershipGrants.every((grant) =>
      grant.adminOption === false
      && grant.inheritOption === true
      && grant.setOption === true)).toBe(true);

    expect(manifest.credentialRequirements.map(({ principalId }) => principalId))
      .toEqual(manifest.principals.map(({ id }) => id));
    expect(new Set(manifest.credentialRequirements.map(({ credentialId }) => credentialId)).size)
      .toBe(manifest.credentialRequirements.length);
    expect(manifest.credentialRequirements.every(({ ownerTicket }) => ownerTicket === "P3-02"))
      .toBe(true);
    expect(manifest.credentialRequirements.find(({ principalId }) => principalId === "migration-admin"))
      .toMatchObject({ lifecycle: "EPHEMERAL_JIT" });
    expect(manifest.credentialRequirements.find(({ principalId }) => principalId === "obs-human"))
      .toMatchObject({
        lifecycle: "JIT_SHORT_LIVED",
        ownerTicket: "P3-02"
      });
    expect(manifest.credentialRequirements.find(
      ({ principalId }) => principalId === "observation-agent"
    )).toMatchObject({
      lifecycle: "MIGRATION_MINTED_UNMANAGED",
      currentProvisioner: "migrations/0057_observation_foundation.sql",
      ownerTicket: "P3-02"
    });
    expect(manifest.credentialRequirements.find(
      ({ principalId }) => principalId === "observation-threshold-operator"
    )).toMatchObject({
      lifecycle: "MIGRATION_MINTED_UNMANAGED",
      currentProvisioner: "migrations/0071_observation_threshold_operator.sql",
      ownerTicket: "P3-02"
    });
    expect(manifest.credentialRequirements.find(
      ({ principalId }) => principalId === "api-support"
    )).toMatchObject({ lifecycle: "ROTATED_SERVICE", ownerTicket: "P3-02" });
    expect(manifest.credentialRequirements.find(
      ({ principalId }) => principalId === "support-config-operator"
    )).toMatchObject({ lifecycle: "JIT_SHORT_LIVED", ownerTicket: "P3-02" });
    expect(manifest.principals
      .filter(({ kind }) => kind === "HUMAN_READ_ONLY" || kind === "HUMAN_EXECUTE_ONLY")
      .map(({ id, roleName, database, directMemberships, effectiveMemberships }) => ({
        id, roleName, database, directMemberships, effectiveMemberships
      }))).toEqual([
        {
          id: "obs-human",
          roleName: "debateai_obs_human",
          database: "debateai",
          directMemberships: [],
          effectiveMemberships: []
        },
        {
          id: "support-config-operator",
          roleName: "debateai_prod_support_config_operator",
          database: "debateai",
          directMemberships: ["debateai_support_config_operator"],
          effectiveMemberships: ["debateai_support_config_operator"]
        }
      ]);
    expect(manifest.credentialRequirements
      .filter(({ principalId }) => /^(?:obs-writer|obs-listener|obs-watchdog)$/u.test(principalId))
      .every(({ lifecycle, currentProvisioner }) =>
        lifecycle === "MIGRATION_MINTED_UNMANAGED"
        && currentProvisioner === "migrations/0034_obs_foundation.sql")).toBe(true);

    expect(manifest.privilegeDisclosures).toEqual([
  {
    "roleName": "debateai_evaluator_api",
    "source": "migrations/0023_evaluator_foundation.sql",
    "grants": [
      "USAGE ON SCHEMA ledger",
      "SELECT, UPDATE ON ledger.sequence_allocator",
      "EXECUTE ON FUNCTION ledger.allocate_sequence()"
    ]
  },
  {
    "roleName": "debateai_evaluator_api",
    "source": "migrations/0029_evaluator_dev_menu_grants.sql",
    "grants": [
      "USAGE ON SCHEMA register",
      "SELECT ON register.register_row,register.register_version"
    ]
  },
  {
    "roleName": "debateai_staff_security_owner",
    "source": "migrations/0092_internal_funded_allowance.sql",
    "grants": [
      "USAGE ON SCHEMA register, billing",
      "SELECT(register_version,row_key,value_json,source_ref) ON register.register_row",
      "SELECT(register_version,sealed,row_count) ON register.register_version",
      "SELECT(owner_ref) ON identity.\"user\"",
      "SELECT,INSERT ON billing.run_charge_scope",
      "EXECUTE ON FUNCTION register.canonical_json_text(text),register._canonical_json_value(text,integer,integer),register._canonical_decimal(text)"
    ]
  },
  {
    "roleName": "debateai_runtime",
    "source": "migrations/0092_internal_funded_allowance.sql",
    "grants": [
      "EXECUTE ON FUNCTION staff.read_internal_funding_policy()",
      "EXECUTE ON FUNCTION staff.read_self_allowance_command(jsonb,text,uuid)",
      "EXECUTE ON FUNCTION staff.configure_internal_allowance(jsonb,uuid,jsonb,jsonb,jsonb)",
      "EXECUTE ON FUNCTION staff.revoke_internal_allowance(jsonb,uuid,jsonb,jsonb,jsonb)",
      "EXECUTE ON FUNCTION billing.read_internal_allowance(uuid,timestamptz)",
      "EXECUTE ON FUNCTION billing.read_internal_allowance_for_run(uuid,timestamptz)",
      "EXECUTE ON FUNCTION billing.record_internal_charge_scope(uuid,uuid,uuid,uuid,timestamptz)",
      "EXECUTE ON FUNCTION billing.read_run_funding_basis(uuid)"
    ]
  },
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0093_internal_provider_admission.sql",
  "grants": [
    "USAGE ON SCHEMA core,ledger",
    "SELECT(run_id,register_version) ON core.run",
    "SELECT(run_id,owner_ref,at_seq) ON core.run_ownership_event",
    "SELECT(run_id,state) ON core.work_item",
    "SELECT(run_id,held_micros) ON ledger.model_spend_hold",
    "SELECT(spend_id,run_id,spend_source,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,spend_phase,recorded_at), INSERT(spend_id,run_id,spend_source,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,spend_phase) ON ledger.model_spend"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0093_internal_provider_admission.sql",
  "grants": [
    "EXECUTE ON FUNCTION billing.read_internal_grant_spent(uuid,uuid,uuid,timestamptz,timestamptz,boolean),billing.read_internal_grant_commitments(uuid,uuid,uuid,uuid)",
    "EXECUTE ON FUNCTION billing.reserve_internal_provider_call(uuid,uuid,bigint,text,text),billing.settle_internal_provider_call(uuid,uuid,text,text,text,bigint,bigint,bigint)",
    "EXECUTE ON FUNCTION billing.read_internal_run_state(uuid)"
  ]
},
// P2L Task 19 (migration 0118): the fast language check's one site-cost writer, a definer owned like 0093's.
{
  "roleName": "debateai_runtime",
  "source": "migrations/0118_language_check_spend.sql",
  "grants": [
    "EXECUTE ON FUNCTION ledger.record_language_check_spend(uuid,text,date,bigint,bigint,bigint)"
  ]
},
// Side-by-side spec §4, §9 (migration 0123 §3-§7), in source order: the release readers (§3); the redefined waiting
// view's re-asserted SELECT (§4); the funding functions redefined in place re-assert 0092/0093's runtime grants (§7's
// funded spend reader among them), and the new funding reader at a version is the one new runtime EXECUTE (§6); the
// append-only spend waiver (§7). The API's role alone records and resolves supersessions and lists a waiting run's
// re-admissions whose START never committed (§4, C11 review); the funding owner reads the waiver (§7).
{
  "roleName": "debateai_runtime",
  "source": "migrations/0123_side_by_side_releases.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.read_current_release()",
    "EXECUTE ON FUNCTION core.read_release_state(text)",
    "SELECT ON core.run_waiting_v",
    "EXECUTE ON FUNCTION billing.reserve_internal_provider_call(uuid,uuid,bigint,text,text)",
    "EXECUTE ON FUNCTION billing.read_internal_run_state(uuid)",
    "EXECUTE ON FUNCTION billing.read_internal_allowance(uuid,timestamptz)",
    "EXECUTE ON FUNCTION staff.revoke_internal_allowance(jsonb,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.read_self_allowance_command(jsonb,text,uuid)",
    "EXECUTE ON FUNCTION staff.read_internal_funding_policy_at(bigint)",
    "SELECT, INSERT ON ledger.model_spend_waiver",
    "EXECUTE ON FUNCTION billing.read_internal_grant_spent(uuid,uuid,uuid,timestamptz,timestamptz,boolean)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0123_side_by_side_releases.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.resolve_run_ref(uuid)",
    "SELECT, INSERT ON core.run_supersession",
    "EXECUTE ON FUNCTION core.list_unstarted_readmissions(uuid)"
  ]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0123_side_by_side_releases.sql",
  "grants": [
    "SELECT ON ledger.model_spend_waiver"
  ]
},
// Side-by-side spec §13 (migration 0124, plan S1, D8), in source order: the activation pointer's one reader for the API's
// role (the runner's login holds debateai_runtime only; 0169, the owner's answer of 8 Nov, grants it the reader too), then the two pass readers
// for the runtime. The release owner and operator stay outside this manifest until Phase 3 (sideBySideReleaseRoles).
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0124_settings_activation.sql",
  "grants": [
    "EXECUTE ON FUNCTION register.read_active_settings_version()"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0124_settings_activation.sql",
  "grants": [
    "EXECUTE ON FUNCTION register.settings_version_passed(text,bigint), register.read_passed_settings_versions(text)"
  ]
},
// Italy clause approval (migration 0125, mission italy-clause-approval S01), in source order: the sign-up writer for the
// API's role alone (as 0095's record_registration_region), then the export reader v2 for the export worker alone.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0125_italy_specific_approval.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_signup_italy_approval(uuid,jsonb)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0125_italy_specific_approval.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_snapshot_v2(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0127_publication_review.sql",
  "grants": [
    "USAGE ON SCHEMA serve",
    "SELECT ON serve.publication_review_request",
    "SELECT, INSERT ON serve.publication_review_decision",
    "SELECT, INSERT, DELETE ON serve.publication_review_copy",
    "SELECT (run_id, asker_id) ON core.run",
    "EXECUTE ON FUNCTION serve.publication_review_run_live(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0127_publication_review.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.authorize_action(jsonb,text)",
    "EXECUTE ON FUNCTION staff.begin_owned_webauthn(uuid,uuid,text,text,text,text,text,text,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION serve.ask_publication_review(text,uuid,uuid,uuid,uuid,uuid,integer)",
    "EXECUTE ON FUNCTION serve.read_publication_review_state(uuid,uuid,uuid)",
    "EXECUTE ON FUNCTION serve.publication_review_approved(uuid,uuid,integer)",
    "EXECUTE ON FUNCTION staff.list_publication_reviews(jsonb,text,integer)",
    "EXECUTE ON FUNCTION staff.open_publication_review(jsonb,text,uuid,text)",
    "EXECUTE ON FUNCTION staff.record_publication_review_copy(jsonb,text,uuid,uuid,uuid,integer,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION staff.decide_publication_review(jsonb,text,uuid,jsonb,uuid,text,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION staff.read_audit_page(jsonb,text,integer,timestamptz,uuid)"
  ]
},
{
  "roleName": "debateai_staff_recovery",
  "source": "migrations/0127_publication_review.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.commit_owner_command(uuid,uuid[],uuid,text,uuid,text,uuid,text,uuid,jsonb)"
  ]
},
// S04 0128: the private report owner and the three callers' exact function grants.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0128_threat_reports.sql",
  "grants": [
    "SELECT (erasure_id, user_id, prepared_at, cancelled_at, committed_at) ON identity.account_erasure_request",
    "EXECUTE ON FUNCTION identity.data_export_lease_user(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0128_threat_reports.sql",
  "grants": [
    "EXECUTE ON FUNCTION ledger.record_question_check_spend(uuid,text,date,bigint,bigint,bigint)",
    "EXECUTE ON FUNCTION staff.keep_threat_report(text,uuid)",
    "EXECUTE ON FUNCTION staff.list_threat_reports(jsonb,text)",
    "EXECUTE ON FUNCTION staff.count_unread_threat_reports(jsonb,text)",
    "EXECUTE ON FUNCTION staff.read_threat_report(jsonb,text,uuid)",
    "EXECUTE ON FUNCTION staff.decide_threat_report(jsonb,text,uuid,text,jsonb)",
    "EXECUTE ON FUNCTION staff.erase_due_threat_reports()",
    "EXECUTE ON FUNCTION staff.hold_threat_report_email(uuid,text)",
    "EXECUTE ON FUNCTION staff.claim_threat_report_alerts(integer)",
    "EXECUTE ON FUNCTION staff.complete_threat_report_alert(uuid,uuid,boolean)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0128_threat_reports.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_threat_reports(uuid,uuid)"]
},
// V4 account memory 0131 (owner rulings N7 and N11): the six account-memory functions for the API's own role (never the
// shared runtime role), the export reader for the export worker alone. No table grant.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0131_v4_account_memory.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_page_reading_level(uuid)",
    "EXECUTE ON FUNCTION identity.save_page_reading_level(uuid,text)",
    "EXECUTE ON FUNCTION identity.read_debate_last_visit(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.record_debate_last_visit(uuid,uuid,jsonb)",
    "EXECUTE ON FUNCTION identity.read_dig_links(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.record_dig_link(uuid,uuid,uuid,text[],text)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0131_v4_account_memory.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_page_memory(uuid,uuid)"]
},
// The Perplexity plan's stores (0132, 0133; task W1-3): the runner's web-evidence functions for the shared runtime role
// (the runner; the API's roles inherit them), the person's choice and the investigation functions for the API's own role,
// the runtime role's reserve reader, report writer and 30-day sweep, and one export reader each. No table grant.
{
  "roleName": "debateai_runtime",
  "source": "migrations/0132_web_evidence.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_web_search(uuid,uuid,text,text,text,text,text,text,text,bigint,smallint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_page(uuid,uuid,uuid,smallint,text,jsonb,bytea,integer,bytea,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_reading(uuid,uuid,uuid,smallint,text,text,smallint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_extract(uuid,uuid,uuid,text,smallint[],jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_picks(uuid,text,uuid[])",
    "EXECUTE ON FUNCTION identity.record_web_pack(uuid,uuid,text,text[],jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_web_evidence(uuid)",
    "EXECUTE ON FUNCTION identity.read_web_page_texts(uuid,uuid[])",
    "EXECUTE ON FUNCTION identity.settle_web_researched(uuid,uuid,text)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0132_web_evidence.sql",
  "grants": ["EXECUTE ON FUNCTION identity.record_web_researched(uuid,uuid,uuid)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0132_web_evidence.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_web_evidence(uuid,uuid)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0133_investigations.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.open_investigation(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.join_investigation(uuid,uuid,uuid,text[],text)",
    "EXECUTE ON FUNCTION identity.touch_investigation(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.close_investigation(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.reopen_investigation(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_investigation(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.record_reserve_event(uuid,text,bigint,uuid,integer,text,timestamptz)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0133_investigations.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_reserve(uuid)",
    "EXECUTE ON FUNCTION identity.read_investigation_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.record_investigation_report(uuid,integer,uuid)",
    "EXECUTE ON FUNCTION identity.wipe_inactive_web_page_text(integer)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0133_investigations.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_investigations(uuid,uuid)"]
},
// The dig model and the month pause (0134; dig-model revision task W2-8): the nested join, the level, rewrite and pause
// readers and Continue for the API's own role, the rewrite turn, writer and readers, the web plan's writer and reader and the
// pause writer and reader for the
// shared runtime role (the runner; the API's roles inherit them), and one export reader. No table grant.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0134_dig_model_and_month_pause.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.join_investigation_nested(uuid,uuid,uuid,text[],text)",
    "EXECUTE ON FUNCTION identity.read_dig_level(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_investigation_dig_levels(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_path_rewrites(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.resume_paused_run(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_run_pause(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_paused_runs(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0134_dig_model_and_month_pause.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_dig_level_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.take_path_rewrite_turn(uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.read_path_rewrite_turn(uuid)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_path_rewrites_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.record_web_plan_path(uuid,text,text,smallint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_web_plan(uuid)",
    "EXECUTE ON FUNCTION identity.record_run_pause(uuid,text,timestamptz,integer,integer,bigint)",
    "EXECUTE ON FUNCTION identity.read_run_pause_of_run(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0134_dig_model_and_month_pause.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_dig_model(uuid,uuid)"]
},
// A dig's picks and its path rewrite's material (0135; dig-model revision task W3-7): the picks' writer for the API's own
// role, the picks' reader, the material's writer and the sweep's list for the shared runtime role (the runner; the API's
// roles inherit them), and one export reader. No table grant.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0135_dig_picks.sql",
  "grants": ["EXECUTE ON FUNCTION identity.record_dig_picks(uuid,uuid,uuid,text,jsonb)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0135_dig_picks.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_dig_picks_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_input(uuid,uuid,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_unwritten_path_rewrites(timestamptz,integer)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0135_dig_picks.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_dig_picks(uuid,uuid)"]
},
// The investigation's final report (0136; R22 task W5-1): the report's reader for the API's own role, the waiting
// closings, the members a report waits for, the writer, a debate's reports and the newest unreported closing's time for
// the shared runtime role (the runner; the API's roles inherit them), and one export reader. No table grant.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0136_investigation_reports.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_investigation_reports(uuid,uuid)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0136_investigation_reports.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_unreported_closings(integer)",
    "EXECUTE ON FUNCTION identity.read_investigation_waiting_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.record_investigation_report_version(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_investigation_reports_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.read_closing_since_of_root(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0136_investigation_reports.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_investigation_reports(uuid,uuid)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0137_public_debates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.join_public_investigation(uuid,uuid,uuid,text[],text,text)",
    "EXECUTE ON FUNCTION identity.record_public_dig_picks(uuid,uuid,jsonb)",
    "EXECUTE ON FUNCTION identity.read_own_public_contributions(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.record_free_public_ask(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0137_public_debates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_public_contribution_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.settle_public_contribution(uuid,text,uuid)",
    "EXECUTE ON FUNCTION identity.record_public_debate_update(uuid,uuid,text,text,uuid,jsonb)",
    "EXECUTE ON FUNCTION identity.read_public_debate_updates(uuid)",
    "EXECUTE ON FUNCTION identity.public_author_name_gone(uuid)",
    "EXECUTE ON FUNCTION identity.read_free_debates_to_publish(integer)",
    "EXECUTE ON FUNCTION core.prepare_free_publication(uuid,uuid)",
    "EXECUTE ON FUNCTION core.publish_free_debate(uuid,uuid,text,jsonb,timestamptz)",
    "EXECUTE ON FUNCTION identity.refuse_free_publication(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_report_charge(uuid,uuid,uuid,integer,bigint)",
    "EXECUTE ON FUNCTION identity.read_public_report_spent(uuid,timestamptz,timestamptz)"
  ]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0137_public_debates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.forget_erased_debate_public(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0137_public_debates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_public_debates(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0138_tree_updates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.take_path_update_turn(uuid,uuid,uuid,text,text,smallint,text,uuid)",
    "EXECUTE ON FUNCTION identity.read_path_update_turn(uuid)",
    "EXECUTE ON FUNCTION identity.record_path_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_in_line(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_path_line_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.read_path_climb_next(uuid)",
    "EXECUTE ON FUNCTION identity.record_main_answer_update(uuid,uuid,uuid,text,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_main_answer_updates_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.read_run_purpose_lines_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.reopen_public_investigation(uuid,integer)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0138_tree_updates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_run_purpose_lines(uuid,uuid,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_path_line(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_main_answer_updates(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_run_purpose_lines(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.close_public_investigation(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0138_tree_updates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.forget_erased_debate_tree_updates(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0138_tree_updates.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_tree_updates(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0139_passage_retention.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_web_shown_quote(uuid,uuid,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_web_shown_quotes(uuid)",
    "EXECUTE ON FUNCTION identity.record_web_reply_text(uuid,uuid,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_web_reply_texts(uuid,uuid[])",
    "EXECUTE ON FUNCTION identity.wipe_debate_passages(uuid,text)",
    "EXECUTE ON FUNCTION identity.read_debates_holding_passages(integer)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0139_passage_retention.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.close_investigation_keeping_texts(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0139_passage_retention.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.forget_erased_debate_passages(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0139_passage_retention.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_passage_retention(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0140_internal_spend_kinds.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.read_team_internal_spent(timestamptz,timestamptz)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0141_path_suggestions.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_path_suggestions(uuid,uuid,uuid,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_path_suggestions_of_run(uuid)"
  ]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0141_path_suggestions.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.forget_erased_debate_path_suggestions(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0141_path_suggestions.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_path_suggestions(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0142_team_limit.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.authorize_action(jsonb,text)",
    "EXECUTE ON FUNCTION staff.begin_owned_webauthn(uuid,uuid,text,text,text,text,text,text,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.read_audit_page(jsonb,text,integer,timestamptz,uuid)",
    "EXECUTE ON FUNCTION staff.read_team_room(bigint)",
    "EXECUTE ON FUNCTION staff.read_team_limit_command(jsonb,text)",
    "EXECUTE ON FUNCTION staff.read_team_limit_page(jsonb,text)",
    "EXECUTE ON FUNCTION staff.set_team_limit(jsonb,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.record_team_practice(jsonb,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.grant_team_limit_partner(jsonb,uuid,jsonb,uuid,uuid,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.revoke_team_limit_partner(jsonb,uuid,jsonb,uuid,uuid,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.claim_team_limit_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_team_limit_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.team_limit_notice_user(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0143_run_handover.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.run_release_now(uuid)",
    "EXECUTE ON FUNCTION identity.run_settings_version_now(uuid)",
    "EXECUTE ON FUNCTION identity.run_work_is_parked(uuid,text,timestamptz)",
    "EXECUTE ON FUNCTION identity.wipe_inactive_web_page_text_of_idle_debates(integer)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0143_run_handover.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.continue_paused_run_in_release(uuid,uuid,text,bigint)"
  ]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0144_ask_clarify_charge.sql",
  "grants": [
    "SELECT, INSERT ON identity.ask_clarify_charge"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0144_ask_clarify_charge.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_ask_clarify_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint)",
    "EXECUTE ON FUNCTION identity.read_ask_clarify_spent(uuid,timestamptz,timestamptz)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0144_ask_clarify_charge.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_ask_clarify(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0145_web_researched_unsettled.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_unsettled_web_researched(integer)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0146_team_allowances.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.configure_internal_allowance(jsonb,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.revoke_internal_allowance(jsonb,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.read_member_allowance_command(jsonb,text,uuid,uuid)",
    "EXECUTE ON FUNCTION staff.read_member_allowance_page(jsonb,text)",
    "EXECUTE ON FUNCTION staff.claim_allowance_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_allowance_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.allowance_notice_user(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0147_public_tree.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_public_dig_parent(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.join_public_tree(uuid,uuid,uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.record_public_material(uuid,uuid,uuid,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.open_public_report(uuid,uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION identity.read_public_tree_of_run(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0147_public_tree.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_public_material(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_dig_input(uuid,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_public_dig_input(uuid)",
    "EXECUTE ON FUNCTION identity.take_public_path_turn(uuid,uuid,uuid,text,text,smallint,text,uuid)",
    "EXECUTE ON FUNCTION identity.record_public_path_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_public_path_line(uuid)",
    "EXECUTE ON FUNCTION identity.read_public_climb_next(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_check_passed(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_public_digs_unsettled(timestamptz,integer)",
    "EXECUTE ON FUNCTION identity.read_public_climbs_owed(integer)",
    "EXECUTE ON FUNCTION identity.mark_public_climb_done(uuid)",
    "EXECUTE ON FUNCTION identity.read_public_answer_updates(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_answer_update(uuid,uuid,uuid,uuid,text,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_public_reports_unwritten(integer)",
    "EXECUTE ON FUNCTION identity.record_public_report(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_public_report_charged_until(uuid)",
    "EXECUTE ON FUNCTION identity.read_public_checks_passed(integer)",
    "EXECUTE ON FUNCTION identity.read_public_page_owed(integer)",
    "EXECUTE ON FUNCTION identity.read_public_reports_owed(integer)",
    "EXECUTE ON FUNCTION identity.record_public_debate_report(uuid,integer,uuid,jsonb)",
    "EXECUTE ON FUNCTION identity.read_public_debate_reports(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_page_skip(uuid,uuid,text,text)",
    "EXECUTE ON FUNCTION identity.read_free_debate_owner(uuid)"
  ]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0147_public_tree.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.forget_erased_debate_public_tree(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0147_public_tree.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_public_tree(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0149_public_report_team_month.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_public_report_spent_by_funding(uuid,timestamptz,timestamptz,boolean)",
    "EXECUTE ON FUNCTION identity.record_public_report_check(uuid,timestamptz,text,text,smallint[],text[],text,text,text,text,integer)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0150_public_review.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.read_public_review_command(jsonb,text,uuid)",
    "EXECUTE ON FUNCTION staff.read_public_review(jsonb,text,uuid)",
    "EXECUTE ON FUNCTION staff.read_public_review_list(jsonb,text)",
    "EXECUTE ON FUNCTION staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.claim_public_review_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_public_review_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.public_review_notice_user(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_public_review_overlay(uuid)",
    "EXECUTE ON FUNCTION identity.public_review_held(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0151_public_flag.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_public_flag_target(uuid)",
    "EXECUTE ON FUNCTION identity.open_public_flag(uuid,uuid,uuid,jsonb,integer,integer,integer)",
    "EXECUTE ON FUNCTION identity.settle_public_flag(uuid,text,text,text,text,integer,integer,numeric)",
    "EXECUTE ON FUNCTION identity.delete_public_flag_words_due()",
    "EXECUTE ON FUNCTION identity.read_public_review_purge_due(integer)",
    "EXECUTE ON FUNCTION identity.public_review_purge(uuid,text,uuid,text,integer,jsonb,text)",
    "EXECUTE ON FUNCTION staff.claim_public_flag_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_public_flag_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.public_flag_notice_user(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.read_public_flag_queue(jsonb,text)",
    "EXECUTE ON FUNCTION staff.public_flag_dismiss(jsonb,uuid,jsonb,uuid,uuid,jsonb)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0152_report_export_and_check_usage.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_public_check_usage(text,uuid,timestamptz,integer,integer,integer,numeric)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0152_report_export_and_check_usage.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_public_flags(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0157_moderation_statements.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_moderation(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0153_dig_tree_settled.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.mark_dig_tree_settled(uuid)",
    "EXECUTE ON FUNCTION identity.dig_is_settled(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0155_owner_answer_writes.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.record_owned_investigation_request(uuid,uuid,uuid,text,uuid,text,text,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION memory.unlink_owned_memory_link(uuid,uuid,text,text)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0156_moderation_notice.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.claim_moderation_notices(integer)",
    "EXECUTE ON FUNCTION identity.read_moderation_notice(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.complete_moderation_notice(uuid,uuid,text)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0157_moderation_statements.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.public_review_act_grounded(jsonb,uuid,jsonb,jsonb,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION identity.record_public_flag_quote(uuid,jsonb)",
    "EXECUTE ON FUNCTION identity.claim_moderation_statements(integer)",
    "EXECUTE ON FUNCTION identity.read_moderation_statement(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.complete_moderation_statement(uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.read_own_moderation_statements(uuid)",
    "EXECUTE ON FUNCTION identity.delete_moderation_words_due()",
    "EXECUTE ON FUNCTION identity.read_own_contribution_review(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.read_public_flag_queue_answered(jsonb,text)",
    "EXECUTE ON FUNCTION staff.public_flag_close(jsonb,uuid,jsonb,uuid,text,uuid,jsonb)",
    "EXECUTE ON FUNCTION identity.claim_public_flag_mail(integer)",
    "EXECUTE ON FUNCTION identity.read_public_flag_mail(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.complete_public_flag_mail(uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.settle_stuck_public_flags()"
  ]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0158_pre_start_charge.sql",
  "grants": [
    "SELECT, INSERT ON identity.pre_start_charge"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0158_pre_start_charge.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_pre_start_charge(uuid,uuid,uuid,uuid,text,text,date,bigint,bigint,bigint)",
    "EXECUTE ON FUNCTION identity.read_pre_start_spent(uuid,timestamptz,timestamptz)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0158_pre_start_charge.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_data_export_pre_start(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0159_start_paths.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.record_start_paths(uuid,jsonb,jsonb)",
    "EXECUTE ON FUNCTION core.read_start_paths(uuid)",
    "EXECUTE ON FUNCTION core.read_start_path_ids(uuid)",
    "EXECUTE ON FUNCTION core.record_carry_on_due(uuid)",
    "EXECUTE ON FUNCTION core.claim_carry_on_due(integer)",
    "EXECUTE ON FUNCTION core.read_carry_on_begun(integer)",
    "EXECUTE ON FUNCTION core.record_carry_on_done(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0160_path_results.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.write_path_root(uuid,text,integer,uuid,text)",
    "EXECUTE ON FUNCTION core.record_path_outcome(uuid,text,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION core.record_path_gap_round(uuid,integer,jsonb,bytea)",
    "EXECUTE ON FUNCTION core.read_path_roots(uuid)",
    "EXECUTE ON FUNCTION core.read_path_outcomes(uuid)",
    "EXECUTE ON FUNCTION core.read_path_gap_round(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0161_path_progress.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.record_path_step(uuid,text,text)",
    "EXECUTE ON FUNCTION core.record_path_point_mark(uuid,text,uuid,text,text)",
    "EXECUTE ON FUNCTION core.read_path_progress(uuid)",
    "EXECUTE ON FUNCTION core.read_carry_on_mark(uuid)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0161_path_progress.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.count_public_reports(uuid,uuid)"
  ]
},
// The V4 start step's saved questions (0162, plan 2026-11-03 Task 39d): the five functions for the API's own role (never the shared
// runtime role), the export reader for the export worker alone, as 0131. No table grant.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0162_saved_questions.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.create_saved_question(uuid,uuid,jsonb,jsonb)",
    "EXECUTE ON FUNCTION identity.save_saved_question(uuid,uuid,integer,jsonb,jsonb)",
    "EXECUTE ON FUNCTION identity.read_saved_questions(uuid,integer)",
    "EXECUTE ON FUNCTION identity.read_saved_question(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.delete_saved_question(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0162_saved_questions.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_saved_questions(uuid,uuid)"]
},
// V4 start step, Task 57c (0165): a failed question gives back its path-list charge. The try's table for the writer's owner (as 0158's
// charge table), the writer with the try, the link at Start and the failed debate's quota read for the shared runtime role, as 0158's.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0165_pre_start_release.sql",
  "grants": ["SELECT, INSERT, UPDATE (run_id, linked_at) ON identity.pre_start_try"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0165_pre_start_release.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_pre_start_try_charge(uuid,uuid,uuid,uuid,text,text,date,bigint,bigint,bigint,text)",
    "EXECUTE ON FUNCTION identity.link_pre_start_try(uuid,text,uuid)",
    "EXECUTE ON FUNCTION identity.read_run_quota_used(uuid,uuid)",
    // Task 57e: the one automatic retry's writer, for the runner (the shared runtime role).
    "EXECUTE ON FUNCTION core.record_work_item_retry(uuid,uuid,timestamptz)"
  ]
},
// Task 57e: whether a failed debate keeps what its charges before Start bought, for the readers' owner (they call it as their definer).
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0165_pre_start_release.sql",
  "grants": ["EXECUTE ON FUNCTION core.run_pre_start_kept(uuid)"]
},
// Task 57f: a failed debate continues where it stopped. The waiver, call by call, for the readers' owner (its readers read it); the facts and
// the re-open for the API's role alone; the waiver's writer (the runner) and its reader (the subscription reader) for the shared runtime role.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0165_pre_start_release.sql",
  "grants": ["SELECT ON ledger.model_spend_call_waiver"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0165_pre_start_release.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.read_run_continue(uuid,uuid)",
    "EXECUTE ON FUNCTION core.continue_failed_run(uuid,uuid,text,bigint)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0165_pre_start_release.sql",
  "grants": [
    "EXECUTE ON FUNCTION ledger.record_call_waiver(uuid,uuid[])",
    "EXECUTE ON FUNCTION ledger.call_waived_attempts(uuid)"
  ]
},
// V4 start step, Task 56g (0166): a public debate's finished main-answer versions 0147 does not hold, ids and times only, whatever the
// debate's state, for the runner's climb (the shared runtime role).
{
  "roleName": "debateai_runtime",
  "source": "migrations/0166_main_answer_times.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_main_answer_times(uuid)"]
},
// V4 start step, Task 56h (0167): a visitor's report of a public debate nothing else can carry, on a run of their own made for it (the API's role).
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0167_public_report_own_carrier.sql",
  "grants": ["EXECUTE ON FUNCTION identity.open_public_report_own_carrier(uuid,uuid,uuid,boolean,uuid)"]
},
// V4 start step, Task 57j (0168): until when a set-aside debate's charges are the site's, for the readers' owner (they call it as their definer)
// and the shared runtime role (packages/budget's subscription reader runs as it). Its table of Continues is read by no role.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0168_set_aside_continue.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.spend_waived_until(uuid)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0168_set_aside_continue.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.spend_waived_until(uuid)"]
},
// V4 start step, Task 57o-fix (0169; the owner's answer of 8 Nov, "Your switched-on one (Recommended)": "the runner may read which settings are
// switched on (a number, nothing private)"): 0124's pointer reader for the runner's role too, for a background piece of an older debate.
// Task 57p (the owner's answer of 8 Nov, "On each piece's record"): the ten writers that store which settings wrote each piece, the runner's alone.
{
  "roleName": "debateai_runtime",
  "source": "migrations/0169_piece_settings_version.sql",
  "grants": ["EXECUTE ON FUNCTION register.read_active_settings_version()",
    "EXECUTE ON FUNCTION identity.record_web_reading_with_settings(uuid,uuid,uuid,smallint,text,text,smallint,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_with_settings(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_investigation_report_version_with_settings(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_path_update_with_settings(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_in_line_with_settings(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_main_answer_update_with_settings(uuid,uuid,uuid,text,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_public_path_update_with_settings(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_public_check_passed_with_settings(uuid,uuid,bigint)",
    "EXECUTE ON FUNCTION identity.record_public_answer_update_with_settings(uuid,uuid,uuid,uuid,text,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea,bigint)",
    "EXECUTE ON FUNCTION identity.record_public_report_with_settings(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0171_security_review_hardening.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.publication_is_current(uuid)",
    "EXECUTE ON FUNCTION identity.request_owner_matches(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0171_security_review_hardening.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.reserve_ask_clarify_charge(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.record_verification_delivery_with_audit(uuid,text,timestamptz,boolean,text,jsonb)"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0171_security_review_hardening.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_run_is_dig(uuid,uuid)"
  ]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0171_security_review_hardening.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.delete_ask_clarify_reservations_due(integer)",
    "EXECUTE ON FUNCTION identity.read_web_page_texts(uuid,uuid[])",
    "EXECUTE ON FUNCTION identity.read_free_debates_to_publish(integer)",
    "EXECUTE ON FUNCTION identity.record_public_report_charge(uuid,uuid,uuid,integer,bigint)",
    "EXECUTE ON FUNCTION identity.record_main_answer_update(uuid,uuid,uuid,text,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_web_reply_texts(uuid,uuid[])",
    "EXECUTE ON FUNCTION identity.read_public_material(uuid)",
    "EXECUTE ON FUNCTION identity.read_public_dig_input(uuid)",
    "EXECUTE ON FUNCTION identity.read_public_answer_updates(uuid)",
    "EXECUTE ON FUNCTION identity.read_public_reports_unwritten(integer)",
    "EXECUTE ON FUNCTION identity.read_public_checks_passed(integer)",
    "EXECUTE ON FUNCTION identity.read_public_page_owed(integer)",
    "EXECUTE ON FUNCTION identity.read_public_reports_owed(integer)",
    "EXECUTE ON FUNCTION identity.read_free_debate_owner(uuid)",
    "EXECUTE ON FUNCTION identity.delete_public_flag_words_due()",
    "EXECUTE ON FUNCTION identity.read_public_review_purge_due(integer)",
    "EXECUTE ON FUNCTION identity.public_review_purge(uuid,text,uuid,text,integer,jsonb,text)",
    "EXECUTE ON FUNCTION identity.settle_web_researched(uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.read_unwritten_path_rewrites(timestamptz,integer)",
    "EXECUTE ON FUNCTION identity.read_unreported_closings(integer)",
    "EXECUTE ON FUNCTION identity.settle_public_contribution(uuid,text,uuid)",
    "EXECUTE ON FUNCTION identity.record_public_debate_update(uuid,uuid,text,text,uuid,jsonb)",
    "EXECUTE ON FUNCTION core.prepare_free_publication(uuid,uuid)",
    "EXECUTE ON FUNCTION core.publish_free_debate(uuid,uuid,text,jsonb,timestamptz)",
    "EXECUTE ON FUNCTION identity.refuse_free_publication(uuid)",
    "EXECUTE ON FUNCTION identity.read_debates_holding_passages(integer)",
    "EXECUTE ON FUNCTION identity.wipe_debate_passages(uuid,text)",
    "EXECUTE ON FUNCTION identity.wipe_inactive_web_page_text_of_idle_debates(integer)",
    "EXECUTE ON FUNCTION identity.read_unsettled_web_researched(integer)",
    "EXECUTE ON FUNCTION identity.read_public_digs_unsettled(timestamptz,integer)",
    "EXECUTE ON FUNCTION identity.read_public_climbs_owed(integer)",
    "EXECUTE ON FUNCTION identity.mark_public_climb_done(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_check_passed(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.record_public_page_skip(uuid,uuid,text,text)",
    "EXECUTE ON FUNCTION identity.record_public_debate_report(uuid,integer,uuid,jsonb)",
    "EXECUTE ON FUNCTION identity.mark_dig_tree_settled(uuid)",
    "EXECUTE ON FUNCTION identity.record_web_search(uuid,uuid,text,text,text,text,text,text,text,bigint,smallint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_page(uuid,uuid,uuid,smallint,text,jsonb,bytea,integer,bytea,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_reading(uuid,uuid,uuid,smallint,text,text,smallint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_extract(uuid,uuid,uuid,text,smallint[],jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_picks(uuid,text,uuid[])",
    "EXECUTE ON FUNCTION identity.record_web_pack(uuid,uuid,text,text[],jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_dig_level_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.take_path_rewrite_turn(uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.read_path_rewrite_turn(uuid)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_plan_path(uuid,text,text,smallint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_run_pause(uuid,text,timestamptz,integer,integer,bigint)",
    "EXECUTE ON FUNCTION identity.read_run_pause_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_input(uuid,uuid,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_investigation_waiting_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.record_investigation_report_version(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_closing_since_of_root(uuid)",
    "EXECUTE ON FUNCTION identity.read_public_contribution_of_run(uuid)",
    "EXECUTE ON FUNCTION identity.take_path_update_turn(uuid,uuid,uuid,text,text,smallint,text,uuid)",
    "EXECUTE ON FUNCTION identity.read_path_update_turn(uuid)",
    "EXECUTE ON FUNCTION identity.record_path_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_in_line(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_path_climb_next(uuid)",
    "EXECUTE ON FUNCTION identity.record_web_shown_quote(uuid,uuid,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_web_reply_text(uuid,uuid,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_path_suggestions(uuid,uuid,uuid,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.run_work_is_parked(uuid,text,timestamptz)",
    "EXECUTE ON FUNCTION identity.record_public_dig_input(uuid,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.take_public_path_turn(uuid,uuid,uuid,text,text,smallint,text,uuid)",
    "EXECUTE ON FUNCTION identity.record_public_path_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_public_climb_next(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_answer_update(uuid,uuid,uuid,uuid,text,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.record_public_report(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_public_report_charged_until(uuid)",
    "EXECUTE ON FUNCTION identity.record_public_report_check(uuid,timestamptz,text,text,smallint[],text[],text,text,text,text,integer)",
    "EXECUTE ON FUNCTION identity.dig_is_settled(uuid)",
    "EXECUTE ON FUNCTION core.read_terminal_recorded_facts(uuid)",
    "EXECUTE ON FUNCTION evaluator.provider_call_request_is_authorized(uuid,text,text,text)",
    "EXECUTE ON FUNCTION serve.record_synthesis_check_inheritance(uuid,uuid,uuid,integer,uuid)",
    "EXECUTE ON FUNCTION staff.threat_report_recipient_user(uuid)",
    "EXECUTE ON FUNCTION staff.erase_due_threat_reports()",
    "EXECUTE ON FUNCTION staff.claim_threat_report_alerts(integer)",
    "EXECUTE ON FUNCTION staff.complete_threat_report_alert(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.claim_team_limit_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_team_limit_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.team_limit_notice_user(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.claim_allowance_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_allowance_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.allowance_notice_user(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.claim_public_review_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_public_review_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.public_review_notice_user(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.claim_public_flag_notices(integer)",
    "EXECUTE ON FUNCTION staff.complete_public_flag_notice(uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.public_flag_notice_user(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.claim_alert_delivery(integer)",
    "EXECUTE ON FUNCTION staff.read_alert_key_mapping(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.settle_alert_delivery(uuid,uuid,text,text)",
    "EXECUTE ON FUNCTION staff.read_alert_delivery_status()",
    "EXECUTE ON FUNCTION staff.read_target_invitation_channel(uuid,uuid,uuid,uuid,uuid)",
    "EXECUTE ON FUNCTION identity.claim_consumer_security_notices(integer)",
    "EXECUTE ON FUNCTION identity.read_consumer_security_notice(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.ack_consumer_security_notice(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.fail_consumer_security_notice(uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.purge_expired_authentication_risk_signals(integer)",
    "EXECUTE ON FUNCTION serve.purge_expired_synthesis_check_removal_notices()",
    "EXECUTE ON FUNCTION legal.purge_expired_acceptance(timestamptz)",
    "EXECUTE ON FUNCTION identity.settle_public_flag(uuid,text,text,text,text,integer,integer,numeric)",
    "EXECUTE ON FUNCTION staff.\"grant\"(jsonb,uuid,jsonb,uuid,text[],uuid,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.accept(uuid,uuid,uuid,uuid,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.authorize_action(jsonb,text)",
    "EXECUTE ON FUNCTION staff.begin_owned_webauthn(uuid,uuid,text,text,text,text,text,text,uuid,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.read_owned_webauthn_challenge(uuid,uuid,text,text,jsonb,jsonb,jsonb)",
    "EXECUTE ON FUNCTION staff.fail_owned_webauthn(uuid,uuid,uuid)",
    "EXECUTE ON FUNCTION staff.complete_owned_webauthn_registration(uuid,uuid,uuid,uuid,uuid,text,text,bigint,jsonb,text[],jsonb)",
    "EXECUTE ON FUNCTION staff.complete_owned_webauthn_assertion(uuid,uuid,uuid,text,bigint,text,text,text,jsonb,jsonb,jsonb,text,text)",
    "EXECUTE ON FUNCTION identity.staff_read_owned_webauthn_key(uuid,uuid,uuid,text)",
    "EXECUTE ON FUNCTION staff.read_alert_user_mapping(uuid)",
    "EXECUTE ON FUNCTION ledger.record_language_check_spend(uuid,text,date,bigint,bigint,bigint)",
    "EXECUTE ON FUNCTION ledger.record_question_check_spend(uuid,text,date,bigint,bigint,bigint)",
    "EXECUTE ON FUNCTION identity.record_ask_clarify_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint)",
    "EXECUTE ON FUNCTION identity.read_consumer_passkey_credential(text,text,text)",
    "EXECUTE ON FUNCTION identity.complete_consumer_passkey_login(jsonb,jsonb)",
    "EXECUTE ON FUNCTION identity.read_consumer_recovery_proof(text,integer)",
    "EXECUTE ON FUNCTION identity.prove_consumer_recovery(jsonb,jsonb)",
    "EXECUTE ON FUNCTION identity.consume_recovery_code_with_audit(uuid,uuid,text,timestamptz,jsonb)",
    "EXECUTE ON FUNCTION core.record_provider_probe(uuid,text,text,text,text,text,timestamptz)",
    "INSERT ON ledger.model_spend",
    "INSERT ON ledger.model_spend_hold",
    "INSERT ON ledger.model_spend_reservation"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0172_moderation_notice_fixes.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.public_review_act_grounded(jsonb,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,text)"
  ]
},
// 0183 (owner's goal of 2026-11-11): a sign-up not finished within 24 hours is deleted. The four functions are the cross-account
// marker's alone, as 0171's sweep; the API runs them outside any request, on its system login, from a gated ten-minute timer.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0183_unfinished_signup_expiry.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.read_unfinished_signups_due(integer)",
    "EXECUTE ON FUNCTION identity.expire_unfinished_signup(uuid)",
    "EXECUTE ON FUNCTION identity.read_unfinished_signup_key_cleanup(integer)",
    "EXECUTE ON FUNCTION identity.complete_unfinished_signup_key_cleanup(uuid)"
  ]
},
// 0185: the switches the site made (which release took the traffic, and from when), so a person's month keeps the plan
// numbers it started with; release keys and instants only (the shared runtime role: the API and the runner).
{
  "roleName": "debateai_runtime",
  "source": "migrations/0185_release_history.sql",
  "grants": ["EXECUTE ON FUNCTION core.read_release_history()"]
},
// 0186: the preview's approved buyers. The yes or no at the pay button, the Owner's list and the one door are the API's billing role's
// alone, which the runner's login does not hold; the audit page beside 0150's goes where 0142's went.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0186_preview_buyers.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.preview_buyer_listed(uuid)",
    "EXECUTE ON FUNCTION staff.read_preview_buyers(jsonb,text)",
    "EXECUTE ON FUNCTION staff.preview_buyer_act(jsonb,uuid,jsonb,jsonb,jsonb)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0186_preview_buyers.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_audit_page_v2(jsonb,text,integer,timestamptz,uuid)"]
},
// 0187: the ids and transports of the own passkeys of the account a sign-in after the first step is bound to. The cross-account
// marker's alone, as 0098's stored-credential read: the API calls it on its authorization system login (X36).
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0187_passkey_allow_credentials.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_consumer_passkey_allow_credentials(text,text)"]
},
// 0188: the Owner's permit for a locked-out account. The Owner's list and the one door are the API's billing role's alone, which the
// runner's login does not hold. The person's steps go to the email route's role, which this manifest does not list.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0188_recovery_permit.sql",
  "grants": [
    "EXECUTE ON FUNCTION staff.read_recovery_permits(jsonb,text)",
    "EXECUTE ON FUNCTION staff.recovery_permit_act(jsonb,uuid,jsonb,jsonb,jsonb)"
  ]
},
// 0189: whether the publication check kept one Free debate of the owner's private. The API's billing role's alone, as 0171's
// identity.read_run_is_dig: the visibility read asks it on the request login, inside the owner's own request.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0189_free_debate_refused_by_check.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_free_debate_refused_by_check(uuid,uuid)"]
},
// 0190: the takedown of a public debate the end-of-debate check deletes, and the Free debates' list read from a place. The
// cross-account marker's, as 0171 gave it 0137's Free publish and list: the API calls both on its system login outside any request.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0190_check_deletes_public_debate.sql",
  "grants": [
    "EXECUTE ON FUNCTION core.take_down_check_deleted_debates(integer)",
    "EXECUTE ON FUNCTION identity.read_free_debates_to_publish_after(integer,timestamptz,uuid)"
  ]
},
// 0192: the country the request's own account chose at sign-up, never the US state. The API's billing role's alone: the billing
// routes ask it on the request login, inside the account's own request.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0192_registration_country_read.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_registration_country(uuid)"]
},
// 0193: the sign-in return that connects Google to the account signing in with the same address. The API's authorization
// role's alone, as 0178's identity.finish_social_callback_v2, which it supersedes for the new release.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0193_google_return_connects_account.sql",
  "grants": ["EXECUTE ON FUNCTION identity.finish_social_callback_v3(jsonb,jsonb)"]
},
// 0194: a person's upvote of a public debate, its withdrawal, and which of the asked debates the account upvoted. The API's
// billing role's alone: the API calls each on the request login, inside the account's own request; no table grant.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0194_public_debate_upvotes.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.cast_public_debate_upvote(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.withdraw_public_debate_upvote(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_own_public_debate_upvotes(uuid,uuid[])"
  ]
},
// 0194: how many accounts upvoted each public debate. The cross-account marker's: the API reads it on its system login inside
// X10's frames, the public list's and (owner, 30 Nov 2026) the public page's own count.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0194_public_debate_upvotes.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_debate_upvote_counts(uuid[])"]
},
// 0194: the account's own upvotes for its export. The export worker's alone, behind 0128's lease gate, as 0162's reader.
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0194_public_debate_upvotes.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_public_debate_upvotes(uuid,uuid)"]
},
// 0194: the sweep of the votes of debates that can never be public again. The cross-account marker's: the API calls it from a
// timer on its system login, outside any request.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0194_public_debate_upvotes.sql",
  "grants": ["EXECUTE ON FUNCTION identity.delete_gone_public_debate_upvotes(integer)"]
},
// 0195: where each report on a public debate stands, for its owner's own pages. The API's billing role's alone, as 0189's
// identity.read_free_debate_refused_by_check: the investigation read asks it on the request login, inside the owner's own request.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0195_public_report_states.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_report_states(uuid,uuid)"]
},
// 0198: the report by email. The press keeps the wish on the request login, inside the person's own request; the mail sweep
// claims, reads and settles on the API's system login (the cross-account marker); the export worker reads the account's wishes.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0198_report_mail_wish.sql",
  "grants": ["EXECUTE ON FUNCTION identity.wish_report_mail(uuid,uuid,uuid,integer,text)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0198_report_mail_wish.sql",
  "grants": ["EXECUTE ON FUNCTION identity.claim_report_mail_wishes(integer)", "EXECUTE ON FUNCTION identity.read_report_mail_wish(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.complete_report_mail_wish(uuid,uuid,text)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0198_report_mail_wish.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_report_mail_wishes(uuid,uuid)"]
},
// 0199: a passkey added right after a sign-in. The grant without a second check and the sign-in methods with whether each
// passkey syncs, both on the API's authorization login inside the person's own request, as 0100's step-up and reader.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0199_passkey_after_sign_in.sql",
  "grants": ["EXECUTE ON FUNCTION identity.grant_passkey_after_sign_in(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v2(jsonb)"]
},
// 0200: sign in with an emailed code. The sign-in steps after a password, the switch, the confirmation that switches codes back on
// and the sign-in completions that write what signed each session in, on the API's authorization login.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0200_emailed_sign_in_code.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_secure_login_identity_v2(bytea)", "EXECUTE ON FUNCTION identity.create_login_challenge_v2(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb)", "EXECUTE ON FUNCTION identity.read_email_code_challenge(jsonb)", "EXECUTE ON FUNCTION identity.request_email_sign_in_code(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_email_code_login(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.switch_off_email_codes(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.switch_on_email_codes(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.begin_email_codes_step_up(jsonb)", "EXECUTE ON FUNCTION identity.complete_email_codes_step_up(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.rotate_email_codes_step_up(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v3(jsonb)", "EXECUTE ON FUNCTION identity.complete_totp_login_v2(uuid,uuid,text,uuid,uuid,text,text,bigint,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)", "EXECUTE ON FUNCTION identity.complete_recovery_login_v2(uuid,uuid,text,uuid,uuid,text,text,uuid,text,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)", "EXECUTE ON FUNCTION identity.complete_social_login_v2(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_secure_totp_enrollment_v2(jsonb,jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_recovery_enrollment_v2(jsonb,jsonb,jsonb)"]
},
// 0200: the passkey sign-in wrapper (as 0098's completion), and the mail worker and its sweeper on the cross-account marker.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0200_emailed_sign_in_code.sql",
  "grants": ["EXECUTE ON FUNCTION identity.complete_consumer_passkey_login_v2(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.claim_email_sign_in_mail(integer)", "EXECUTE ON FUNCTION identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer)", "EXECUTE ON FUNCTION identity.prune_email_sign_in(integer)"]
},
// 0200: the switch and the sign-in steps in the account's export.
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0200_emailed_sign_in_code.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_email_sign_in(uuid,uuid)"]
},
// 0201: a new passkey waits. The grant after a sign-in, the enrollment, the passkey and provider confirmations, the sign-in
// methods, a method's removal, "It was me", "Remove it", the notice's reader and the emailed confirmation code, on the API's
// authorization login.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0201_new_passkey_wait.sql",
  "grants": ["EXECUTE ON FUNCTION identity.grant_passkey_after_sign_in_v2(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.begin_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_consumer_passkey_enrollment_v3(jsonb,jsonb,jsonb)", "EXECUTE ON FUNCTION identity.begin_consumer_security_step_up_v2(jsonb)", "EXECUTE ON FUNCTION identity.complete_consumer_security_step_up_v2(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.rotate_passkey_trust_step_up(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_social_step_up_v2(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v4(jsonb)", "EXECUTE ON FUNCTION identity.read_new_passkeys(jsonb)", "EXECUTE ON FUNCTION identity.trust_new_passkey(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.remove_new_passkey(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.remove_consumer_auth_method_v2(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.read_email_confirm_code(jsonb)", "EXECUTE ON FUNCTION identity.request_email_confirm_code(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_email_confirm_code(jsonb,jsonb)"]
},
// 0201: the mail worker and its sweeper over both queues, on the cross-account marker.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0201_new_passkey_wait.sql",
  "grants": ["EXECUTE ON FUNCTION identity.claim_email_sign_in_mail_v2(integer)", "EXECUTE ON FUNCTION identity.finish_email_sign_in_mail_v2(uuid,uuid,boolean,integer,integer)", "EXECUTE ON FUNCTION identity.prune_email_sign_in_v2(integer)"]
},
// 0201: the passkeys born new in the account's export.
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0201_new_passkey_wait.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_new_passkeys(uuid,uuid)"]
},
// 0202: one dig per card under a public debate's main question. The card's state, the API's billing role's alone, as 0147's join and its
// read of a dig's parent: the asks route reads it on the request login.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0202_public_card_dig.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_card_state(uuid,text)"]
},
// 0203: a session survives a change of its browser line. The two session lookups without the comparison of the request's
// User-Agent hash, on the API's authorization login, the only login the two they supersede were granted to.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0203_session_survives_browser_line_change.sql",
  "grants": ["EXECUTE ON FUNCTION identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)", "EXECUTE ON FUNCTION identity.authenticate_account_erasure_status_session_v2(text,timestamptz)"]
},
// 0204: what the person's own lists need, for a page of their debates at once; the answer list reads it on the request login, as 0132's and
// 0133's run-keyed readers.
{
  "roleName": "debateai_runtime",
  "source": "migrations/0204_own_list_totals.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_own_run_totals(uuid,uuid[])"]
},
// 0206: the runner's refusal of a contribution with its reason, on the cross-account marker as 0137's settle; the reason of a refusal for its
// own person, on the request login as 0189's and 0137's readers; and the outcomes of the reports a public page shows, as that page's reader.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0206_refusal_reasons_and_report_reservation.sql",
  "grants": ["EXECUTE ON FUNCTION identity.settle_public_contribution_refused(uuid,uuid,text)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0206_refusal_reasons_and_report_reservation.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_free_debate_refusal(uuid,uuid)", "EXECUTE ON FUNCTION identity.read_own_dig_refusals(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_own_public_report_refusals(uuid,uuid)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0206_refusal_reasons_and_report_reservation.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes(uuid)"]
},
// 0207: what a debate really cost in AI money. Each charge's list price and basis written by the logins that write the charge (the
// cross-account marker, as 0171 left the INSERT on ledger.model_spend); the two reads for the staff owner, who owns the Owner's two
// doors; the doors on the API's billing role, as 0196's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0207_ai_cost.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.record_spend_basis(uuid,bigint,text)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0207_ai_cost.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_ai_cost_span(integer,integer)", "EXECUTE ON FUNCTION ledger.read_ai_cost_debate(uuid)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0207_ai_cost.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_ai_cost(jsonb,text,integer,integer)", "EXECUTE ON FUNCTION staff.read_ai_cost_debate(jsonb,text,uuid)"]
},
// 0208: remember this device. Remembering a browser right after its sign-in, the password sign-in a remembered browser finishes,
// and the signed-in person's count and "forget them all", on the API's authorization login as 0200's sign-in steps; the export
// worker's reader of the remembered browsers.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0208_remembered_device.sql",
  "grants": ["EXECUTE ON FUNCTION identity.remember_device(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.complete_remembered_device_login(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.forget_remembered_devices(jsonb,jsonb)", "EXECUTE ON FUNCTION identity.read_remembered_devices(jsonb)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0208_remembered_device.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_remembered_devices(uuid,uuid)"]
},
// 0209: a gate re-opened from the Team page. The Owner's one door, which uses the key proof and writes the audit row, on the API's
// billing role as 0188's door; the body its proof binds is no login's.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0209_gate_reopen.sql",
  "grants": ["EXECUTE ON FUNCTION staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb)"]
},
// 0231: a session checked without a write. The session lookup that reads its checks without a lock, on the API's authorization
// login, the only login the lookup before it was granted to.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0231_session_check_without_a_write.sql",
  "grants": ["EXECUTE ON FUNCTION identity.authenticate_session_t9_v3(text,timestamptz,timestamptz)"]
},
// 0232: the list of public debates kept in a table of its own. The list's one read, on the API's system login inside the public
// list's cross-account frame (X10), the marker's as 0194's count; the tables are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0232_public_listing.sql",
  "grants": ["EXECUTE ON FUNCTION serve.read_public_listing(integer,integer)"]
},
// 0234: the Owner's AI problems. The read for the staff owner, who owns the Owner's door; the door on the API's billing role, as
// 0207's.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0234_ai_problems.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_ai_problems(integer)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0234_ai_problems.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_ai_problems(jsonb,text,integer)"]
},
// 0235: reading the AIs' work. The person's "Help us improve" on the API's authorization login, as 0200's; the three opening
// functions for the staff owner, who owns the team's doors; the five doors on the API's billing role, as 0196's and 0234's.
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0235_ai_work_reading.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_improve_setting(jsonb)", "EXECUTE ON FUNCTION identity.turn_off_improve_setting(jsonb,jsonb)",
    "EXECUTE ON FUNCTION identity.turn_on_improve_setting(jsonb,jsonb)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0235_ai_work_reading.sql",
  "grants": ["EXECUTE ON FUNCTION identity.ai_work_open_internal(uuid,uuid,uuid,boolean)",
    "EXECUTE ON FUNCTION identity.ai_work_sealed_internal(uuid,uuid,uuid)", "EXECUTE ON FUNCTION identity.ai_work_confirm_internal(uuid,uuid,boolean)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0235_ai_work_reading.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_ai_problems_v2(jsonb,text,integer,boolean)", "EXECUTE ON FUNCTION staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean)",
    "EXECUTE ON FUNCTION staff.confirm_ai_work(jsonb,text,uuid,boolean)", "EXECUTE ON FUNCTION staff.read_ai_work_readers(jsonb,text)",
    "EXECUTE ON FUNCTION staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb)"]
},
// 0236: every AI call of one debate. The read for the staff owner, who owns the door; the door on the API's billing role, as 0235's
// door to the AI problems.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0236_debate_ai_calls.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0236_debate_ai_calls.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean)"]
},
// 0237: publishing waits for its checks. The press, the owner's read and "Stop waiting" on the request login inside the owner's own
// request, as 0198's wish; the sweep's list, try, end and two publish steps on the API's system login, as 0171 moved the Free publish.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0237_publish_waits.sql",
  "grants": ["EXECUTE ON FUNCTION core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer,text)", "EXECUTE ON FUNCTION identity.read_own_publish_wait(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.mark_publish_wait_seen(uuid,uuid)", "EXECUTE ON FUNCTION identity.read_own_publish_waits(uuid,uuid[])",
    "EXECUTE ON FUNCTION identity.cancel_publish_wait(uuid,uuid)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0237_publish_waits.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_publish_waits_due(integer)", "EXECUTE ON FUNCTION identity.take_publish_wait_try(uuid,integer)",
    "EXECUTE ON FUNCTION identity.end_publish_wait(uuid,text,jsonb)", "EXECUTE ON FUNCTION core.prepare_waiting_publication(uuid,uuid)",
    "EXECUTE ON FUNCTION core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz,text)"]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0237_publish_waits.sql",
  "grants": ["EXECUTE ON FUNCTION identity.forget_erased_debate_publish_wait(uuid)"]
},
// 0238: cache writes. 0236's read and door under new names, each call with what it wrote to the prompt cache: the read for the
// staff owner, who owns the door; the door on the API's billing role, as 0236's.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0238_cache_write_tokens.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0238_cache_write_tokens.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)"]
},
// 0240: the backups the two AI reads missed. 0234's read and 0238's read under new names, each with the backups they missed, and
// 0235's and 0238's doors to them: each read for the staff owner, who owns the doors; each door on the API's billing role.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0240_backups_in_ai_reads.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_ai_problems_v2(integer)", "EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0240_backups_in_ai_reads.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_ai_problems_v3(jsonb,text,integer,boolean)",
    "EXECUTE ON FUNCTION staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean)"]
},
// 0241: the export's improve setting and publish waits. Two readers behind 0128's lease gate, for the export worker alone.
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0241_export_improve_setting_and_publish_waits.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_improve_setting(uuid,uuid)", "EXECUTE ON FUNCTION identity.read_data_export_publish_waits(uuid,uuid)"]
},
// 0242: late, not lost. The runner's open, queues, take, wait, failure, end and retention and the ordinary lists without the late
// items, the estimate's read and the email's claim and completion on the cross-account marker; the person's two reads and the team's
// three doors on the API's billing role; the doors' three bodies for the staff owner, who owns the doors; the erasure's forget on the
// erasure login.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0242_late_work.sql",
  "grants": ["EXECUTE ON FUNCTION identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_late_stories_due(integer)", "EXECUTE ON FUNCTION identity.read_late_reports_due(text,integer)",
    "EXECUTE ON FUNCTION identity.read_unreported_closings_v2(integer)", "EXECUTE ON FUNCTION identity.read_public_reports_unwritten_v2(integer)",
    "EXECUTE ON FUNCTION identity.take_late_work_try(text,uuid)", "EXECUTE ON FUNCTION identity.wait_late_work_try(text,uuid)",
    "EXECUTE ON FUNCTION identity.record_late_work_failure(text,uuid,text,text,boolean,boolean)", "EXECUTE ON FUNCTION identity.end_late_work(text,uuid,text,text)",
    "EXECUTE ON FUNCTION identity.retire_late_work(integer)", "EXECUTE ON FUNCTION identity.read_late_work_site_owed(integer)",
    "EXECUTE ON FUNCTION identity.mark_late_work_site_settled(text,uuid,timestamptz)", "EXECUTE ON FUNCTION identity.run_story_is_late(uuid)",
    "EXECUTE ON FUNCTION identity.run_story_late_try_running(uuid)", "EXECUTE ON FUNCTION identity.read_late_work_room_due(integer)",
    "EXECUTE ON FUNCTION identity.grant_late_work_room(text,uuid)", "EXECUTE ON FUNCTION identity.claim_late_work_mail(integer)",
    "EXECUTE ON FUNCTION identity.complete_late_work_mail(text,uuid,uuid,boolean)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0242_late_work.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_own_late_work(uuid,uuid)", "EXECUTE ON FUNCTION identity.read_own_late_public_reports(uuid,uuid)",
    "EXECUTE ON FUNCTION staff.read_late_work(jsonb,text,integer,boolean)", "EXECUTE ON FUNCTION staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)",
    "EXECUTE ON FUNCTION staff.read_site_share(jsonb,text,uuid[])"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0242_late_work.sql",
  "grants": ["EXECUTE ON FUNCTION identity.late_work_list_internal(integer)", "EXECUTE ON FUNCTION identity.press_late_work_internal(text,uuid,uuid,uuid)",
    "EXECUTE ON FUNCTION identity.late_work_site_share_internal(uuid[])"]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0242_late_work.sql",
  "grants": ["EXECUTE ON FUNCTION identity.forget_erased_debate_late_work(uuid)"]
},
// 0243: what a debate was expected to take. The ask's writer, the waiting line's read and the estimator's two reads on the cross-account marker; the person's
// own read and the Owner's comparison door on the API's billing role; the door's body for the staff owner, who owns the door; the
// erasure's forget on the erasure login.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0243_run_expected_figure.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.record_run_expected_figure(uuid,bigint,bigint,bigint,text,integer,integer,integer,integer,integer,integer,integer)",
    "EXECUTE ON FUNCTION ledger.read_run_expected_high(uuid)",
    "EXECUTE ON FUNCTION ledger.read_expected_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])",
    "EXECUTE ON FUNCTION ledger.read_expected_call_charges(date,integer)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0243_run_expected_figure.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_own_run_expected(uuid,uuid)", "EXECUTE ON FUNCTION staff.read_expected_comparison(jsonb,text,integer,integer)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0243_run_expected_figure.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_expected_comparison(integer,integer)"]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0243_run_expected_figure.sql",
  "grants": ["EXECUTE ON FUNCTION identity.forget_erased_debate_expected_figure(uuid)"]
},
// 0245: the key touch unlocks the team tools. The member's note and read on the API's billing role, as 0242's doors; the audit
// row's reader and writer on the cross-account marker, as 0088's alert claim since 0171; root's take is no login's.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0245_team_tools_unlock.sql",
  "grants": ["EXECUTE ON FUNCTION staff.request_tools_unlock(jsonb,text)", "EXECUTE ON FUNCTION staff.read_tools_unlock(jsonb,text)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0245_team_tools_unlock.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_tools_unlock_unalerted(integer)", "EXECUTE ON FUNCTION staff.record_tools_unlock_alert(uuid,jsonb)"]
},
// 0247: deleting a debate takes its digs. Its own schema, which the release before does not count, and in it the person's prepare,
// resume and finalize and the check's prepare on the erasure login, as 0178's entry point; the two helpers are no login's.
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0247_delete_takes_the_digs.sql",
  "grants": ["USAGE ON SCHEMA erasure_digs", "EXECUTE ON FUNCTION erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)",
    "EXECUTE ON FUNCTION erasure_digs.resume_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)",
    "EXECUTE ON FUNCTION erasure_digs.finalize_private_run_erasure_with_digs(uuid,timestamptz,timestamptz,integer,integer)",
    "EXECUTE ON FUNCTION erasure_digs.prepare_synthesis_check_erasures_with_digs(integer)"]
},
// 0248: a dig is deleted alone only when the rule allows it. Its own schema, which the release before does not count, and in it the
// person's Delete with the rule, on the erasure login, as 0247's prepare.
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0248_dig_deleted_alone_rule.sql",
  "grants": ["USAGE ON SCHEMA erasure_dig_rule", "EXECUTE ON FUNCTION erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)"]
},
// 0249: the list of public debates read by language. Its two reads, on the API's system login inside the public list's
// cross-account frame (X10), the marker's as 0232's read.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0249_public_listing_languages.sql",
  "grants": ["EXECUTE ON FUNCTION serve.read_public_listing_languages()", "EXECUTE ON FUNCTION serve.read_public_listing_in(text[],integer,integer)"]
},
// 0250: the one check on a dig of a public debate. Its own schema, which the release before does not count, and in it the runner's and
// the API sweep's functions on the cross-account marker and the owner's three on the API's billing role; the helpers are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0250_one_check_with_a_proposed_version.sql",
  "grants": ["USAGE ON SCHEMA dig_check", "EXECUTE ON FUNCTION dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)", "EXECUTE ON FUNCTION dig_check.read_rounds(uuid)", "EXECUTE ON FUNCTION dig_check.take_round_turn(uuid,uuid,smallint,smallint)", "EXECUTE ON FUNCTION dig_check.read_nothing_new(uuid[])", "EXECUTE ON FUNCTION dig_check.record_page_unchecked(uuid,uuid,text)", "EXECUTE ON FUNCTION dig_check.record_part_answer(uuid,smallint,text,jsonb,bytea)", "EXECUTE ON FUNCTION dig_check.read_part_answers(uuid,smallint)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0250_one_check_with_a_proposed_version.sql",
  "grants": ["USAGE ON SCHEMA dig_check", "EXECUTE ON FUNCTION dig_check.read_own_rounds(uuid,uuid)", "EXECUTE ON FUNCTION dig_check.submit(uuid,uuid,smallint,jsonb,bytea,text[],boolean)", "EXECUTE ON FUNCTION dig_check.open_own_waiting(uuid,uuid)"]
},
// 0252: the help chat's saved conversations. Its own schema, which the release before does not count, and in it the support login's
// writers, the staff owner's three readers for its doors; the team's doors on the billing role, as 0235's; the export's reader on the worker.
{
  "roleName": "debateai_support",
  "source": "migrations/0252_help_chat_conversations.sql",
  "grants": ["USAGE ON SCHEMA support_chat", "EXECUTE ON FUNCTION support_chat.resolve(text,uuid)", "EXECUTE ON FUNCTION support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea)", "EXECUTE ON FUNCTION support_chat.expire_due(integer)", "EXECUTE ON FUNCTION support_chat.erase_orphans(integer)", "EXECUTE ON FUNCTION support_chat.erase_by_operator(text,text,text)", "EXECUTE ON FUNCTION support_chat.erase_owner(uuid)", "EXECUTE ON FUNCTION support_chat.live_owner_count(uuid)", "EXECUTE ON FUNCTION support_chat.list_wrapped_keys()", "EXECUTE ON FUNCTION support_chat.replace_wrapped_key(uuid,bytea,bytea)", "EXECUTE ON FUNCTION support_chat.assert_key_coverage()"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0252_help_chat_conversations.sql",
  "grants": ["USAGE ON SCHEMA support_chat", "EXECUTE ON FUNCTION support_chat.list_internal(timestamp with time zone,integer,text)", "EXECUTE ON FUNCTION support_chat.hold_internal(uuid)", "EXECUTE ON FUNCTION support_chat.sealed_internal(uuid)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0252_help_chat_conversations.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_help_chats(jsonb,text,timestamp with time zone,integer,text)", "EXECUTE ON FUNCTION staff.open_help_chat(jsonb,text,uuid,uuid,jsonb)", "EXECUTE ON FUNCTION staff.confirm_help_chat(jsonb,text,uuid,uuid)", "EXECUTE ON FUNCTION staff.read_help_chat_readers(jsonb,text)", "EXECUTE ON FUNCTION staff.change_help_chat_reader(jsonb,uuid,jsonb,jsonb,jsonb)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0252_help_chat_conversations.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_help_chats(uuid,uuid)"]
},
// 0253: a failed debate keeps its texts for 30 days. The sweep's deletion and list that read the hold, and a run's attempts whose charge
// the site took over (the run's own ceilings), on the cross-account marker alone, as 0171 left the runner's; the 30 days and the rule
// are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0253_failed_debate_keeps_its_texts.sql",
  "grants": ["EXECUTE ON FUNCTION identity.wipe_debate_passages_after_hold(uuid,text)", "EXECUTE ON FUNCTION identity.read_debates_holding_passages_after_hold(integer)",
    "EXECUTE ON FUNCTION ledger.call_waived_attempts_of_run(uuid)"]
},
// 0254: a failure says what and where. The runner's two writers (a failure's row, a refused prompt) and the passage sweep's wipe of refused
// prompts, on the cross-account marker; the later Team page list and the two guards are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0254_failure_says_what_and_where.sql",
  "grants": ["EXECUTE ON FUNCTION core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid)",
    "EXECUTE ON FUNCTION identity.read_refused_prompt_room(uuid)", "EXECUTE ON FUNCTION identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION identity.read_debates_holding_refused_prompts(integer)", "EXECUTE ON FUNCTION identity.wipe_refused_prompts(uuid)"]
},
// 0255: Start's decision that nothing was typed, kept with a public dig's picks: the API's join writes it with the picks (the billing role,
// as 0137's writer), and the runner reads it (the cross-account marker, as 0250's functions).
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0255_nothing_typed_at_start.sql",
  "grants": ["EXECUTE ON FUNCTION identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0255_nothing_typed_at_start.sql",
  "grants": ["EXECUTE ON FUNCTION dig_check.read_nothing_typed(uuid)"]
},
// 0256: a person's private copy of a public debate. Its own schema, which the release before does not count, and in it the API's five doors
// on the billing role (each only inside the person's own request), the runner's thirteen and the take-down's one on the cross-account
// marker, and the export's reader on the worker; the helpers are no login's.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0256_private_copy.sql",
  "grants": ["USAGE ON SCHEMA held_copy", "EXECUTE ON FUNCTION held_copy.join_dig(uuid,uuid,uuid,uuid,uuid,text)", "EXECUTE ON FUNCTION held_copy.record_picks(uuid,uuid,jsonb,boolean)", "EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)", "EXECUTE ON FUNCTION held_copy.read_own_copy(uuid,uuid)", "EXECUTE ON FUNCTION held_copy.delete_copy(uuid,uuid)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0256_private_copy.sql",
  "grants": ["USAGE ON SCHEMA held_copy", "EXECUTE ON FUNCTION held_copy.read_dig(uuid)", "EXECUTE ON FUNCTION held_copy.read_material(uuid)", "EXECUTE ON FUNCTION held_copy.record_input(uuid,text,jsonb,bytea)", "EXECUTE ON FUNCTION held_copy.read_input(uuid)", "EXECUTE ON FUNCTION held_copy.read_line(uuid)", "EXECUTE ON FUNCTION held_copy.read_answers(uuid)", "EXECUTE ON FUNCTION held_copy.read_climb_next(uuid)", "EXECUTE ON FUNCTION held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)", "EXECUTE ON FUNCTION held_copy.read_turn(uuid)", "EXECUTE ON FUNCTION held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)", "EXECUTE ON FUNCTION held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)", "EXECUTE ON FUNCTION held_copy.mark_finished(uuid)", "EXECUTE ON FUNCTION held_copy.read_unfinished(timestamptz,integer)", "EXECUTE ON FUNCTION held_copy.take_down(uuid)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0256_private_copy.sql",
  "grants": ["USAGE ON SCHEMA held_copy", "EXECUTE ON FUNCTION held_copy.read_data_export(uuid,uuid)"]
},
// 0257: failed debates and digs on the Team page, and Reopen: the team's three doors and the person's tick on the API's billing role, the
// doors' bodies to the doors' owner, the API's sweeps on the cross-account marker, the export's reader to the worker; the guards, the
// rules a press and an email read and the waiting press's facts are no login's.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0257_failed_tasks_list_and_reopen.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_failed_tasks(jsonb,text,integer,boolean)",
    "EXECUTE ON FUNCTION staff.read_failed_run_reopen(jsonb,text,uuid,boolean)",
    "EXECUTE ON FUNCTION staff.reopen_failed_run(jsonb,text,uuid,text,uuid,jsonb,boolean,boolean,timestamp with time zone,text,bigint,boolean)",
    "EXECUTE ON FUNCTION identity.wish_finished_mail(uuid,uuid,text,boolean)",
    "EXECUTE ON FUNCTION identity.read_finished_mail_wish(uuid,uuid)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0257_failed_tasks_list_and_reopen.sql",
  "grants": ["EXECUTE ON FUNCTION core.failed_tasks_list_internal(integer)",
    "EXECUTE ON FUNCTION core.failed_run_facts_internal(uuid)",
    "EXECUTE ON FUNCTION core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0257_failed_tasks_list_and_reopen.sql",
  "grants": ["EXECUTE ON FUNCTION core.read_waiting_reopens(integer)",
    "EXECUTE ON FUNCTION core.take_waiting_reopen(uuid,integer,text,text,bigint)",
    "EXECUTE ON FUNCTION core.drop_waiting_reopen(uuid,integer)",
    "EXECUTE ON FUNCTION identity.claim_finished_mails(integer)",
    "EXECUTE ON FUNCTION identity.read_finished_mail(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.complete_finished_mail(uuid,uuid,text)",
    "EXECUTE ON FUNCTION core.claim_run_failure_mails(integer,text[])",
    "EXECUTE ON FUNCTION core.complete_run_failure_mail(uuid,integer,uuid,boolean,boolean)",
    "EXECUTE ON FUNCTION core.retire_run_failures(integer)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0257_failed_tasks_list_and_reopen.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_finished_mail_wishes(uuid,uuid)"]
},
// 0258: the failed task's door and the team alarms. The alarms' writer and retirement on the cross-account marker (the runner's login
// and the API's system login); the door's inner functions and the alarms' list to the staff owner its doors run as; the four doors to
// the API's billing role; the tables, the alarms' guard and the 90 days are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0258_failed_task_door_and_team_alarms.sql",
  "grants": ["EXECUTE ON FUNCTION core.record_team_alarm(text,uuid,jsonb,text)", "EXECUTE ON FUNCTION core.retire_team_alarms(integer)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0258_failed_task_door_and_team_alarms.sql",
  "grants": ["EXECUTE ON FUNCTION identity.failed_task_state_internal(uuid)", "EXECUTE ON FUNCTION identity.failed_task_items_internal(uuid)", "EXECUTE ON FUNCTION identity.failed_task_open_internal(uuid,uuid,text,uuid,text,uuid,boolean,text[])",
    "EXECUTE ON FUNCTION identity.failed_task_sealed_internal(uuid,uuid)", "EXECUTE ON FUNCTION identity.failed_task_confirm_internal(uuid,uuid,boolean,text[])", "EXECUTE ON FUNCTION core.team_alarm_list_internal(integer,boolean)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0258_failed_task_door_and_team_alarms.sql",
  "grants": ["EXECUTE ON FUNCTION staff.list_failed_task_content(jsonb,text,uuid,boolean)", "EXECUTE ON FUNCTION staff.open_failed_task(jsonb,text,uuid,text,uuid,text,uuid,jsonb,boolean,text[])",
    "EXECUTE ON FUNCTION staff.confirm_failed_task(jsonb,text,uuid,boolean,text[])", "EXECUTE ON FUNCTION staff.read_team_alarms(jsonb,text,integer,boolean)"]
},
// 0260: a dig's rewrite and a report's answer served not checked. The runner's six writers (twins of 0169's and 0197's with the mark) on the
// cross-account marker; the owner's reader of the marked reports on the API's billing role; the page's reader on the runtime role.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0260_rewrite_and_answer_served_not_checked.sql",
  "grants": ["EXECUTE ON FUNCTION identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)",
    "EXECUTE ON FUNCTION identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_with_check(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_in_line_with_check(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)",
    "EXECUTE ON FUNCTION identity.record_path_rewrite_attempt_with_check(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)",
    "EXECUTE ON FUNCTION identity.record_public_path_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0260_rewrite_and_answer_served_not_checked.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_report_checks(uuid,uuid)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0260_rewrite_and_answer_served_not_checked.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes_v3(uuid)"]
},
// 0261: the end of a debate that cannot continue. The team's End door and the person's read on the API's billing role, the door's body to
// the door's owner, the ends by themselves and the ended email's claim on the cross-account marker; the table and its guard are no login's.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0261_failed_run_end.sql",
  "grants": ["EXECUTE ON FUNCTION staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)",
    "EXECUTE ON FUNCTION core.read_failed_run_end(uuid,uuid)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0261_failed_run_end.sql",
  "grants": ["EXECUTE ON FUNCTION core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0261_failed_run_end.sql",
  "grants": ["EXECUTE ON FUNCTION core.end_waiting_runs(integer,text[])", "EXECUTE ON FUNCTION identity.claim_ended_mails(integer)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0261_failed_run_end.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_run_ends(uuid,uuid)"]
},
// 0262: a private copy's way out. The copy's one Delete in its own erasure schema, which the release before does not count, on the erasure
// login; in 0256's schema the API's five more doors on the billing role, the runner's eight more on the cross-account marker and the
// export's reader of how the copy's digs ended on the worker.
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0262_private_copy_way_out.sql",
  "grants": ["USAGE ON SCHEMA erasure_held_copy", "EXECUTE ON FUNCTION erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0262_private_copy_way_out.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid)", "EXECUTE ON FUNCTION held_copy.join_reserved(uuid,uuid,uuid)", "EXECUTE ON FUNCTION held_copy.release_reservation(uuid,uuid)", "EXECUTE ON FUNCTION held_copy.reopen_dig(uuid,uuid,uuid)", "EXECUTE ON FUNCTION held_copy.read_own_page(uuid,uuid)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0262_private_copy_way_out.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.record_end(uuid,text,text)", "EXECUTE ON FUNCTION held_copy.read_round(uuid)", "EXECUTE ON FUNCTION held_copy.read_reopened(timestamptz,integer)", "EXECUTE ON FUNCTION held_copy.note_trouble(uuid)", "EXECUTE ON FUNCTION held_copy.is_copy_dig(uuid)", "EXECUTE ON FUNCTION held_copy.join_bound(uuid)", "EXECUTE ON FUNCTION held_copy.read_bound(timestamptz,integer)", "EXECUTE ON FUNCTION held_copy.clear_trouble(uuid)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0262_private_copy_way_out.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.read_data_export_way_out(uuid,uuid)"]
},
// 0264: the list of a person's private copies, and the public references of the page rows their copy's digs hang under: the API's two
// more doors in 0256's schema, on the billing role.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0264_private_copy_list.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.list_own_copies(uuid)", "EXECUTE ON FUNCTION held_copy.read_own_parent_refs(uuid,uuid)"]
},
// 0265: a private copy when its public debate is hidden or closed: the API's doors for material sealed again after a review and for which
// runs of the person's list are digs of a copy, on the billing role; the runner's writer of a row with the not-checked mark, the newest material, the clean close of a dig, its list, and the hold on a
// dig, on the cross-account marker.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0265_private_copy_closed_pages.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer)", "EXECUTE ON FUNCTION held_copy.read_own_copy_digs(uuid,uuid[])",
    "EXECUTE ON FUNCTION held_copy.read_own_newest_material(uuid,uuid)", "EXECUTE ON FUNCTION held_copy.confirm_material(uuid,uuid,uuid,integer)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0265_private_copy_closed_pages.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.record_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,text)",
    "EXECUTE ON FUNCTION held_copy.read_newest_material(uuid)", "EXECUTE ON FUNCTION held_copy.close_dig(uuid)", "EXECUTE ON FUNCTION held_copy.read_closed_owed(integer)",
    "EXECUTE ON FUNCTION held_copy.take_dig_hold(uuid,uuid)", "EXECUTE ON FUNCTION held_copy.release_dig_hold(uuid,uuid)"]
},
// 0266: a private copy's material by review revision: the API's reader of the page's text revision for the person's own dig, and the first
// material kept with it, on the billing role.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0266_private_copy_review_revision.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.read_own_text_revision(uuid,uuid)", "EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea,integer)"]
},
// 0267: support hears of a set-up fault and what the site paid: the support email's three-argument claim on the cross-account marker; the
// two AI cost reads with what the site paid to the staff owner, and the Owner's two doors to them on the billing role, as 0207's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0267_setup_fault_mail_and_site_paid.sql",
  "grants": ["EXECUTE ON FUNCTION core.claim_run_failure_mails_v2(integer,text[],text[])"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0267_setup_fault_mail_and_site_paid.sql",
  "grants": ["EXECUTE ON FUNCTION core.setup_mail_held_internal()"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0267_setup_fault_mail_and_site_paid.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_ai_cost_span_v2(integer,integer)", "EXECUTE ON FUNCTION ledger.read_ai_cost_debate_v2(uuid)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0267_setup_fault_mail_and_site_paid.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_ai_cost_v2(jsonb,text,integer,integer)", "EXECUTE ON FUNCTION staff.read_ai_cost_debate_v2(jsonb,text,uuid)",
    "EXECUTE ON FUNCTION staff.read_setup_mail_held(jsonb,text,boolean)"]
},
// 0268: a skipped turn on the team's list: the runner's writer and the API's twelve months' sweep on the cross-account marker, the list to
// the staff owner the team's door runs as, the door to the API's billing role; the table and its guard are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0268_skipped_turn_rows.sql",
  "grants": ["EXECUTE ON FUNCTION core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text)", "EXECUTE ON FUNCTION core.retire_run_turn_skips(integer)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0268_skipped_turn_rows.sql",
  "grants": ["EXECUTE ON FUNCTION core.skipped_turns_list_internal(integer)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0268_skipped_turn_rows.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_skipped_turns(jsonb,text,integer,boolean)"]
},
// 0269: a private copy after a review: the runner's sweep that settles the pages of copies, and the API's three doors for the notices to
// copy owners (asked on its system login), all on the cross-account marker.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0269_private_copy_after_a_review.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.settle_copy_pages(integer)", "EXECUTE ON FUNCTION held_copy.claim_notices(integer)",
    "EXECUTE ON FUNCTION held_copy.read_notice(uuid,uuid)", "EXECUTE ON FUNCTION held_copy.complete_notice(uuid,uuid,text)"]
},
// 0269: the site's deletion of a copy whose public debate stayed closed for good past its keep days, on the erasure login.
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0269_private_copy_after_a_review.sql",
  "grants": ["EXECUTE ON FUNCTION erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid)"]
},
// 0270: how long a debate takes until its answer is ready: the room's estimator read beside 0243's, on the API's system login inside the
// estimator's cross-account frame (X20), the marker's as 0243's reads.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0270_run_ready_minutes.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_expected_ready_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])"]
},
// 0272: a private copy's dig check: 0262's reservation's answer for a place, read only, for a dig's brief inside the copy; the API's door in
// 0256's schema, on the billing role.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0272_private_copy_dig_check.sql",
  "grants": ["EXECUTE ON FUNCTION held_copy.check_dig(uuid,uuid,uuid,uuid,text)"]
},
// 0274: when a running debate is usually ready: the person's own read of their debate's kind and its first AI call, on the API's request
// login inside the person's own request, as 0261's person read.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0274_run_ready_by.sql",
  "grants": ["EXECUTE ON FUNCTION ledger.read_own_run_ready_kind(uuid,uuid)"]
},
// 0276: what an open page is told the moment it changes: the marks, read across accounts, on the API's system login alone; whether a
// sign-in is still good, read without using it, on the login that looks sign-ins up (0231).
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0276_live_marks.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_live_public_marks(uuid[])", "EXECUTE ON FUNCTION identity.read_live_own_marks(uuid[])",
    "EXECUTE ON FUNCTION identity.read_live_debate_marks(uuid[],uuid[])"]
},
{
  "roleName": "debateai_authorization_runtime",
  "source": "migrations/0276_live_marks.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_live_sessions(text[])"]
},
// 0277: what was made before Start comes back when we stop the debate. The tables for the writer's owner, as 0165's try table, with the three core
// questions its readers ask; the writer on the system login alone, as 0171 made 0144's; the link and the person's readers, which ask whose
// connection it is, on the shared runtime role.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0277_before_start_link.sql",
  "grants": [
    "SELECT, INSERT ON identity.ask_clarify_try",
    "SELECT, INSERT ON identity.before_start_link",
    "EXECUTE ON FUNCTION core.run_line(uuid)",
    "EXECUTE ON FUNCTION core.before_start_given_back_until(uuid,boolean)",
    "EXECUTE ON FUNCTION core.run_cancelled_by_person(uuid)"
  ]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0277_before_start_link.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.record_ask_clarify_try_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint,text)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0277_before_start_link.sql",
  "grants": [
    "EXECUTE ON FUNCTION identity.link_before_start_calls(uuid,text,uuid)",
    "EXECUTE ON FUNCTION identity.read_before_start_spent(uuid,timestamptz,timestamptz)",
    "EXECUTE ON FUNCTION identity.read_before_start_given_back(uuid,uuid,uuid,timestamptz,timestamptz,boolean)",
    "EXECUTE ON FUNCTION identity.read_run_quota_used_v2(uuid,uuid)"
  ]
 },
// 0279: a waiting debate or dig started in the new release on the same run: the start and the read of a waiting dig's place, on the API's
// login. The hop itself is nobody's to call.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0279_waiting_run_handover.sql",
  "grants": ["EXECUTE ON FUNCTION identity.start_waiting_run_in_release(uuid,timestamptz,text,bigint)", "EXECUTE ON FUNCTION identity.read_waiting_dig(uuid)"]
},
// 0280: what is kept beside a debate's answer: its parts' writer and reader, the copy's turn and whether there is an end game, the
// runtime's alone, as 0160's gap round's.
{
  "roleName": "debateai_runtime",
  "source": "migrations/0280_path_result.sql",
  "grants": ["EXECUTE ON FUNCTION core.record_path_result_part(uuid,text,jsonb,bytea)", "EXECUTE ON FUNCTION core.read_path_result_parts(uuid,text)",
    "EXECUTE ON FUNCTION core.read_end_game_turn(uuid)", "EXECUTE ON FUNCTION core.run_has_end_game(uuid)"]
},
// 0281: the result on a public page: the writer of a debate's own pieces and the reader, the API runtime's, as 0147's page copy and its reader.
{
  "roleName": "debateai_runtime",
  "source": "migrations/0281_public_debate_result.sql",
  "grants": ["EXECUTE ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb,jsonb)", "EXECUTE ON FUNCTION identity.read_public_debate_result(uuid)"]
},
// 0281: an update's own writer (the page's sweep) and decision 36's purge of the piece beside every purged copy, the cross-account marker's
// alone, as 0171 made 0137's page writer and 0151's purge.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0281_public_debate_result.sql",
  "grants": ["EXECUTE ON FUNCTION identity.record_public_debate_result_update(uuid,uuid,jsonb)", "EXECUTE ON FUNCTION identity.purge_public_debate_results(integer)"]
},
// 0282: the counts of each minute behind the team's "right now" page. The writer's functions and the alarm emails' read on the
// cross-account marker (the API's system login), the read's body to the staff owner its door runs as, the door to the API's billing
// role; the five tables are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0282_right_now_counts.sql",
  "grants": ["EXECUTE ON FUNCTION core.right_now_measure(timestamptz,jsonb,text,timestamptz,integer)",
    "EXECUTE ON FUNCTION core.right_now_usual(timestamptz,jsonb,integer)",
    "EXECUTE ON FUNCTION core.right_now_record(timestamptz,jsonb)",
    "EXECUTE ON FUNCTION core.right_now_mail_step(text,text,text,date,timestamptz)",
    "EXECUTE ON FUNCTION core.right_now_retire(timestamptz)",
    "EXECUTE ON FUNCTION core.right_now_read_internal(timestamptz,timestamptz)"]
},
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0282_right_now_counts.sql",
  "grants": ["EXECUTE ON FUNCTION core.right_now_read_internal(timestamptz,timestamptz)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0282_right_now_counts.sql",
  "grants": ["EXECUTE ON FUNCTION staff.read_right_now(jsonb,text,timestamptz)"]
},
// 0292: what was given back counts when the debate finishes. The finish's writer on the system login alone, which records every debate's end; the
// link and the readers, which ask whose connection it is, on the shared runtime role, as 0277's; the rule's questions for the readers' owner.
{
  "roleName": "debateai_staff_security_owner",
  "source": "migrations/0292_set_aside_finish.sql",
  "grants": [
    "SELECT ON ledger.set_aside_finish",
    "SELECT ON identity.before_start_frozen",
    "EXECUTE ON FUNCTION ledger.counted_again_at(uuid)",
    "EXECUTE ON FUNCTION core.before_start_given_back_until_v2(uuid)",
    "EXECUTE ON FUNCTION core.run_question_is_open_again(uuid)"
  ]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0292_set_aside_finish.sql",
  "grants": [
    "EXECUTE ON FUNCTION ledger.record_set_aside_finish(uuid)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0292_set_aside_finish.sql",
  "grants": [
    "EXECUTE ON FUNCTION ledger.read_set_aside_finishes(uuid,timestamptz,timestamptz)",
    "EXECUTE ON FUNCTION identity.link_before_start_calls_v2(uuid,text,uuid)",
    "EXECUTE ON FUNCTION identity.read_before_start_spent_v2(uuid,timestamptz,timestamptz)",
    "EXECUTE ON FUNCTION identity.read_before_start_given_back_v2(uuid,uuid,uuid,timestamptz,timestamptz,boolean)",
    "EXECUTE ON FUNCTION identity.read_run_quota_used_v3(uuid,uuid)"
  ]
},
// 0293: a person takes back a debate or a dig that waits: the Cancel, the hold of its kept question and the person's read of the ones away, on
// the API's login; the read of every account's started ones on the system login alone.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0293_waiting_run_cancel.sql",
  "grants": ["EXECUTE ON FUNCTION identity.hold_waiting_question(uuid,uuid,uuid)", "EXECUTE ON FUNCTION identity.read_waiting_questions(uuid)", "EXECUTE ON FUNCTION identity.cancel_waiting_run(uuid,uuid)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0293_waiting_run_cancel.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_started_questions(integer)"]
},
// 0297: several cards of a public debate in one dig: Start's hold, its join and its release, on the API's request login inside the
// person's own request, as 0147's join; which cards are being dug, on the public page's own login; their mark on the system login alone;
// the other cards of a person's own digs, on the export worker.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0297_linked_public_cards.sql",
  "grants": ["EXECUTE ON FUNCTION identity.hold_public_cards(uuid,uuid,uuid,text[])",
    "EXECUTE ON FUNCTION identity.join_public_cards(uuid,uuid,uuid,uuid,text[])", "EXECUTE ON FUNCTION identity.release_public_cards(uuid,uuid)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0297_linked_public_cards.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_cards(uuid)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0297_linked_public_cards.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_live_card_marks(uuid[])", "EXECUTE ON FUNCTION identity.count_public_dig_cards(uuid)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0297_linked_public_cards.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_linked_cards(uuid,uuid)"]
},
// 0298: the team's alarms about work that waits too long, on the cross-account marker (the API's system login); the two tables are no login's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0298_waiting_alarms.sql",
  "grants": ["EXECUTE ON FUNCTION core.work_alarm_look(text,timestamptz,integer,timestamptz,uuid,interval,interval,interval,interval)",
    "EXECUTE ON FUNCTION core.claim_work_alarm_notice(text,timestamptz)",
    "EXECUTE ON FUNCTION core.settle_work_alarm_notice(uuid,timestamptz,boolean)",
    "EXECUTE ON FUNCTION core.read_waiting_line_counts(timestamptz)"]
},
// 0296: Make public is a request the site keeps: the press, the page, the list and "Stop" on the API's request login inside the owner's own
// request; the sweep, the alarm's count and the live marks on its system login; the erasure's forget; the account's export.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0296_publish_requests.sql",
  "grants": ["EXECUTE ON FUNCTION core.open_publish_request(uuid,uuid,uuid,uuid,text,text,integer,text,text)",
    "EXECUTE ON FUNCTION identity.read_own_publish_request(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.mark_publish_request_seen(uuid,uuid)",
    "EXECUTE ON FUNCTION identity.read_own_publish_requests(uuid,uuid[])",
    "EXECUTE ON FUNCTION identity.cancel_publish_request(uuid,uuid)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0296_publish_requests.sql",
  "grants": ["EXECUTE ON FUNCTION identity.settle_publish_requests(integer)",
    "EXECUTE ON FUNCTION identity.read_publish_requests_due(integer)",
    "EXECUTE ON FUNCTION identity.take_publish_request_try(uuid,integer)",
    "EXECUTE ON FUNCTION identity.hold_publish_request_try(uuid,uuid,integer)",
    "EXECUTE ON FUNCTION identity.keep_publish_request_checks(uuid,uuid,text,text[])",
    "EXECUTE ON FUNCTION identity.record_publish_request_try(uuid,uuid,text,text,jsonb,jsonb,integer)",
    "EXECUTE ON FUNCTION core.prepare_requested_publication(uuid,uuid,uuid)",
    "EXECUTE ON FUNCTION core.publish_requested_debate(uuid,uuid,uuid,text,jsonb,timestamptz,text)",
    "EXECUTE ON FUNCTION identity.read_publish_requests_waiting()",
    "EXECUTE ON FUNCTION identity.read_publish_request_list_marks(uuid[])",
    "EXECUTE ON FUNCTION identity.read_publish_request_debate_marks(uuid[],uuid[])"]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0296_publish_requests.sql",
  "grants": ["USAGE ON SCHEMA erasure_publish_request", "EXECUTE ON FUNCTION erasure_publish_request.forget_erased_debate(uuid)"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0296_publish_requests.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_data_export_publish_requests(uuid,uuid)"]
},
// 0295: a person's Delete kept until the site has finished it: the press and its passes on the erasure login, what a person's own request reads
// or asks on the request login, the marks, the late count and the kept questions on the cross-account marker, and whether a debate is leaving.
{
  "roleName": "debateai_runtime",
  "source": "migrations/0295_debate_deletion_request.sql",
  "grants": ["USAGE ON SCHEMA debate_deletion",
    "EXECUTE ON FUNCTION debate_deletion.is_leaving(uuid)",
    "EXECUTE ON FUNCTION debate_deletion.publish_may_go_on(uuid)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0295_debate_deletion_request.sql",
  "grants": ["USAGE ON SCHEMA debate_deletion",
    "EXECUTE ON FUNCTION debate_deletion.read_own(uuid,uuid)",
    "EXECUTE ON FUNCTION debate_deletion.leaving_of(uuid)",
    "EXECUTE ON FUNCTION debate_deletion.ask_question(uuid,uuid,integer)",
    "EXECUTE ON FUNCTION debate_deletion.keep_question(uuid,uuid)",
    "EXECUTE ON FUNCTION debate_deletion.leaving_questions(uuid)"]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0295_debate_deletion_request.sql",
  "grants": ["USAGE ON SCHEMA debate_deletion",
    "EXECUTE ON FUNCTION debate_deletion.press(uuid,uuid,uuid,uuid,text,integer)",
    "EXECUTE ON FUNCTION debate_deletion.advance(uuid)",
    "EXECUTE ON FUNCTION debate_deletion.due(integer)"]
},
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0295_debate_deletion_request.sql",
  "grants": ["USAGE ON SCHEMA debate_deletion",
    "EXECUTE ON FUNCTION debate_deletion.overdue(integer)",
    "EXECUTE ON FUNCTION debate_deletion.retire(integer)",
    "EXECUTE ON FUNCTION debate_deletion.take_questions(integer)",
    "EXECUTE ON FUNCTION debate_deletion.live_list_marks(uuid[])",
    "EXECUTE ON FUNCTION debate_deletion.live_debate_marks(uuid[],uuid[])"]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0295_debate_deletion_request.sql",
  "grants": ["USAGE ON SCHEMA debate_deletion",
    "EXECUTE ON FUNCTION debate_deletion.read_data_export(uuid,uuid)"]
},
// 0294: a debate or dig that waits for AIs: the writer, the count, the way back in line and the restarts on the system login; the line's view, the
// reads of one run and the start of one that is back on the API's login; how long an AI has been away on the shared runtime role. The tables are nobody's.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0294_waiting_for_ais.sql",
  "grants": ["EXECUTE ON FUNCTION core.record_run_ais_wait(uuid,text,timestamptz)", "EXECUTE ON FUNCTION core.count_ais_wait(timestamptz)",
    "EXECUTE ON FUNCTION core.return_run_to_line(uuid,uuid,text,timestamptz)", "EXECUTE ON FUNCTION core.runs_restarted_since(timestamptz)",
    "EXECUTE ON FUNCTION identity.read_served_questions(integer)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0294_waiting_for_ais.sql",
  "grants": ["EXECUTE ON FUNCTION core.run_waits_for_ais(uuid)", "SELECT ON core.run_in_line_v", "EXECUTE ON FUNCTION core.run_is_back_in_line(uuid)",
    "EXECUTE ON FUNCTION core.start_returned_run(uuid,timestamptz,text,bigint)",
    "EXECUTE ON FUNCTION identity.hold_run_question(uuid,uuid,uuid)", "EXECUTE ON FUNCTION identity.read_away_questions(uuid)", "EXECUTE ON FUNCTION identity.take_back_waiting_run(uuid,uuid)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0294_waiting_for_ais.sql",
  "grants": ["EXECUTE ON FUNCTION core.provider_absent_since(text)"]
},
// 0300: the email of a debate or dig that waits: the tick on the API's login, the two of its sweep on the system login.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0300_waiting_mail.sql",
  "grants": ["EXECUTE ON FUNCTION identity.follow_waiting_mails()", "EXECUTE ON FUNCTION identity.claim_unstarted_mails(integer)"]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0300_waiting_mail.sql",
  "grants": ["EXECUTE ON FUNCTION identity.wish_waiting_mail(uuid,uuid,text,boolean)"]
},
// 0301: a cleaned version of a debate, kept until its owner answers: the site's own work and the live marks on the API's system login, the
// owner's read and answer on its request login, a public page's mark, the erasure's forget in a schema of its own, and the account's export.
{
  "roleName": "debateai_rls_all_accounts",
  "source": "migrations/0301_cleaned_versions.sql",
  "grants": [
    "USAGE ON SCHEMA cleaned_version",
    "EXECUTE ON FUNCTION cleaned_version.read_stand(uuid)",
    "EXECUTE ON FUNCTION cleaned_version.read_due(integer)",
    "EXECUTE ON FUNCTION cleaned_version.take_try(uuid,integer)",
    "EXECUTE ON FUNCTION cleaned_version.hold_try(uuid,uuid,integer)",
    "EXECUTE ON FUNCTION cleaned_version.end_try(uuid,uuid,integer)",
    "EXECUTE ON FUNCTION cleaned_version.begin(uuid,uuid,text,integer,text,text,jsonb,boolean,text,text)",
    "EXECUTE ON FUNCTION cleaned_version.record_part_answer(uuid,text,integer,bigint,jsonb,bytea)",
    "EXECUTE ON FUNCTION cleaned_version.note_unanswered(uuid,integer,integer,bigint)",
    "EXECUTE ON FUNCTION cleaned_version.finish(uuid,text,jsonb,bytea)",
    "EXECUTE ON FUNCTION cleaned_version.read_current(uuid)",
    "EXECUTE ON FUNCTION cleaned_version.record_words_result(uuid,uuid,jsonb,integer,integer,bigint)",
    "EXECUTE ON FUNCTION cleaned_version.mark_out_of_date(uuid,text)",
    "EXECUTE ON FUNCTION cleaned_version.may_publish(uuid,text,text)",
    "EXECUTE ON FUNCTION cleaned_version.mark_published(uuid,uuid,text,text,jsonb)",
    "EXECUTE ON FUNCTION cleaned_version.settle(uuid,integer)",
    "EXECUTE ON FUNCTION cleaned_version.read_list_marks(uuid[])",
    "EXECUTE ON FUNCTION cleaned_version.read_debate_marks(uuid[],uuid[])"
  ]
},
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0301_cleaned_versions.sql",
  "grants": [
    "USAGE ON SCHEMA cleaned_version",
    "EXECUTE ON FUNCTION cleaned_version.read_own(uuid,uuid)",
    "EXECUTE ON FUNCTION cleaned_version.read_own_list(uuid,uuid[])",
    "EXECUTE ON FUNCTION cleaned_version.answer_own(uuid,uuid,uuid,uuid,text,text,text,jsonb,bytea)"
  ]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0301_cleaned_versions.sql",
  "grants": [
    "USAGE ON SCHEMA cleaned_version",
    "EXECUTE ON FUNCTION cleaned_version.read_public_mark(uuid)"
  ]
},
{
  "roleName": "debateai_erasure_runtime",
  "source": "migrations/0301_cleaned_versions.sql",
  "grants": [
    "USAGE ON SCHEMA erasure_cleaned_version",
    "EXECUTE ON FUNCTION erasure_cleaned_version.forget_erased_debate(uuid)"
  ]
},
{
  "roleName": "debateai_data_export_worker",
  "source": "migrations/0301_cleaned_versions.sql",
  "grants": [
    "USAGE ON SCHEMA cleaned_version",
    "EXECUTE ON FUNCTION cleaned_version.read_data_export(uuid,uuid)"
  ]
},
// 0302: one dig per open point of a public page. 0202's read of a card's state for one more kind of reference, the API's billing role's alone, as that one.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0302_public_open_point_dig.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_point_state(uuid,text)"]
},
// 0303: an open point of a public page is held as a card is (0297): Start's hold, its join and its release, on the API's request login inside
// the person's own request; which points are being dug, on the public page's own login.
{
  "roleName": "debateai_billing_runtime",
  "source": "migrations/0303_public_open_point_hold.sql",
  "grants": ["EXECUTE ON FUNCTION identity.hold_public_point(uuid,uuid,uuid,text)",
    "EXECUTE ON FUNCTION identity.join_public_point(uuid,uuid,uuid,uuid,text)", "EXECUTE ON FUNCTION identity.release_public_point(uuid,uuid)"]
},
{
  "roleName": "debateai_runtime",
  "source": "migrations/0303_public_open_point_hold.sql",
  "grants": ["EXECUTE ON FUNCTION identity.read_public_points(uuid)"]
}
]);
    expect(manifest.privilegeRevocations).toEqual([
      {
        roleName: "debateai_billing_runtime",
        source: "migrations/0171_security_review_hardening.sql",
        revokes: [
          "EXECUTE ON FUNCTION identity.join_public_investigation(uuid,uuid,uuid,text[],text,text)",
          "EXECUTE ON FUNCTION identity.join_investigation(uuid,uuid,uuid,text[],text)",
          "EXECUTE ON FUNCTION identity.close_investigation(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.read_investigation(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.record_reserve_event(uuid,text,bigint,uuid,integer,text,timestamptz)",
          "EXECUTE ON FUNCTION identity.read_investigation_dig_levels(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.read_path_rewrites(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.read_paused_runs(uuid)",
          "EXECUTE ON FUNCTION identity.read_path_line(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.read_main_answer_updates(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.close_public_investigation(uuid,uuid)",
          "EXECUTE ON FUNCTION legal.purge_expired_acceptance(timestamptz)"
        ]
      },
      {
        roleName: "debateai_runtime",
        source: "migrations/0171_security_review_hardening.sql",
        revokes: [
          "EXECUTE ON FUNCTION identity.read_reserve(uuid)",
          "EXECUTE ON FUNCTION identity.wipe_inactive_web_page_text(integer)",
          "EXECUTE ON FUNCTION identity.read_public_report_spent(uuid,timestamptz,timestamptz)",
          "EXECUTE ON FUNCTION identity.reopen_public_investigation(uuid,integer)",
          "EXECUTE ON FUNCTION identity.record_investigation_report(uuid,integer,uuid)",
          "EXECUTE ON FUNCTION staff.keep_threat_report(text,uuid)",
          "EXECUTE ON FUNCTION staff.keep_threat_report_with_email(text,uuid,text)",
          "EXECUTE ON FUNCTION identity.read_authentication_risk_signals_for_recovery(uuid)",
          "EXECUTE ON FUNCTION staff.read_team_internal_spent(timestamptz,timestamptz)",
          "EXECUTE ON FUNCTION staff.begin_invitation_challenge(uuid,uuid,text,text,text)",
          "EXECUTE ON FUNCTION staff.begin_owner_possession_challenge(uuid,uuid,uuid,text,text,text,text)",
          "EXECUTE ON FUNCTION staff.begin_registration_challenge(uuid,uuid,text,text)",
          "EXECUTE ON FUNCTION staff.complete_invitation_proof(uuid,uuid,uuid,text,bigint,text,text)",
          "EXECUTE ON FUNCTION staff.complete_owner_possession(uuid,uuid,uuid,text,bigint,text,text)",
          "EXECUTE ON FUNCTION identity.record_verification_delivery_with_audit(uuid,timestamptz,boolean,text,jsonb)",
          "EXECUTE ON FUNCTION identity.read_account_security_hold(uuid)",
          "EXECUTE ON FUNCTION identity.read_web_page_texts(uuid,uuid[])",
          "EXECUTE ON FUNCTION identity.read_free_debates_to_publish(integer)",
          "EXECUTE ON FUNCTION identity.record_public_report_charge(uuid,uuid,uuid,integer,bigint)",
          "EXECUTE ON FUNCTION identity.record_main_answer_update(uuid,uuid,uuid,text,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.read_web_reply_texts(uuid,uuid[])",
          "EXECUTE ON FUNCTION identity.read_public_material(uuid)",
          "EXECUTE ON FUNCTION identity.read_public_dig_input(uuid)",
          "EXECUTE ON FUNCTION identity.read_public_answer_updates(uuid)",
          "EXECUTE ON FUNCTION identity.read_public_reports_unwritten(integer)",
          "EXECUTE ON FUNCTION identity.read_public_checks_passed(integer)",
          "EXECUTE ON FUNCTION identity.read_public_page_owed(integer)",
          "EXECUTE ON FUNCTION identity.read_public_reports_owed(integer)",
          "EXECUTE ON FUNCTION identity.read_free_debate_owner(uuid)",
          "EXECUTE ON FUNCTION identity.delete_public_flag_words_due()",
          "EXECUTE ON FUNCTION identity.read_public_review_purge_due(integer)",
          "EXECUTE ON FUNCTION identity.public_review_purge(uuid,text,uuid,text,integer,jsonb,text)",
          "EXECUTE ON FUNCTION identity.settle_web_researched(uuid,uuid,text)",
          "EXECUTE ON FUNCTION identity.read_unwritten_path_rewrites(timestamptz,integer)",
          "EXECUTE ON FUNCTION identity.read_unreported_closings(integer)",
          "EXECUTE ON FUNCTION identity.settle_public_contribution(uuid,text,uuid)",
          "EXECUTE ON FUNCTION identity.record_public_debate_update(uuid,uuid,text,text,uuid,jsonb)",
          "EXECUTE ON FUNCTION core.prepare_free_publication(uuid,uuid)",
          "EXECUTE ON FUNCTION core.publish_free_debate(uuid,uuid,text,jsonb,timestamptz)",
          "EXECUTE ON FUNCTION identity.refuse_free_publication(uuid)",
          "EXECUTE ON FUNCTION identity.read_debates_holding_passages(integer)",
          "EXECUTE ON FUNCTION identity.wipe_debate_passages(uuid,text)",
          "EXECUTE ON FUNCTION identity.wipe_inactive_web_page_text_of_idle_debates(integer)",
          "EXECUTE ON FUNCTION identity.read_unsettled_web_researched(integer)",
          "EXECUTE ON FUNCTION identity.read_public_digs_unsettled(timestamptz,integer)",
          "EXECUTE ON FUNCTION identity.read_public_climbs_owed(integer)",
          "EXECUTE ON FUNCTION identity.mark_public_climb_done(uuid)",
          "EXECUTE ON FUNCTION identity.record_public_check_passed(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.record_public_page_skip(uuid,uuid,text,text)",
          "EXECUTE ON FUNCTION identity.record_public_debate_report(uuid,integer,uuid,jsonb)",
          "EXECUTE ON FUNCTION identity.mark_dig_tree_settled(uuid)",
          "EXECUTE ON FUNCTION identity.record_web_search(uuid,uuid,text,text,text,text,text,text,text,bigint,smallint,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_web_page(uuid,uuid,uuid,smallint,text,jsonb,bytea,integer,bytea,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_web_reading(uuid,uuid,uuid,smallint,text,text,smallint,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_web_extract(uuid,uuid,uuid,text,smallint[],jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_web_picks(uuid,text,uuid[])",
          "EXECUTE ON FUNCTION identity.record_web_pack(uuid,uuid,text,text[],jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.read_dig_level_of_run(uuid)",
          "EXECUTE ON FUNCTION identity.take_path_rewrite_turn(uuid,uuid,text)",
          "EXECUTE ON FUNCTION identity.read_path_rewrite_turn(uuid)",
          "EXECUTE ON FUNCTION identity.record_path_rewrite(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_web_plan_path(uuid,text,text,smallint,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_run_pause(uuid,text,timestamptz,integer,integer,bigint)",
          "EXECUTE ON FUNCTION identity.read_run_pause_of_run(uuid)",
          "EXECUTE ON FUNCTION identity.record_path_rewrite_input(uuid,uuid,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.read_investigation_waiting_of_run(uuid)",
          "EXECUTE ON FUNCTION identity.record_investigation_report_version(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.read_closing_since_of_root(uuid)",
          "EXECUTE ON FUNCTION identity.read_public_contribution_of_run(uuid)",
          "EXECUTE ON FUNCTION identity.take_path_update_turn(uuid,uuid,uuid,text,text,smallint,text,uuid)",
          "EXECUTE ON FUNCTION identity.read_path_update_turn(uuid)",
          "EXECUTE ON FUNCTION identity.record_path_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_path_rewrite_in_line(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.read_path_climb_next(uuid)",
          "EXECUTE ON FUNCTION identity.record_web_shown_quote(uuid,uuid,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_web_reply_text(uuid,uuid,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_path_suggestions(uuid,uuid,uuid,text,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.run_work_is_parked(uuid,text,timestamptz)",
          "EXECUTE ON FUNCTION identity.record_public_dig_input(uuid,text,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.take_public_path_turn(uuid,uuid,uuid,text,text,smallint,text,uuid)",
          "EXECUTE ON FUNCTION identity.record_public_path_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.read_public_climb_next(uuid)",
          "EXECUTE ON FUNCTION identity.record_public_answer_update(uuid,uuid,uuid,uuid,text,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.record_public_report(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea)",
          "EXECUTE ON FUNCTION identity.read_public_report_charged_until(uuid)",
          "EXECUTE ON FUNCTION identity.record_public_report_check(uuid,timestamptz,text,text,smallint[],text[],text,text,text,text,integer)",
          "EXECUTE ON FUNCTION identity.dig_is_settled(uuid)",
          "EXECUTE ON FUNCTION core.read_terminal_recorded_facts(uuid)",
          "EXECUTE ON FUNCTION evaluator.provider_call_request_is_authorized(uuid,text,text,text)",
          "EXECUTE ON FUNCTION serve.record_synthesis_check_inheritance(uuid,uuid,uuid,integer,uuid)",
          "EXECUTE ON FUNCTION staff.threat_report_recipient_user(uuid)",
          "EXECUTE ON FUNCTION staff.erase_due_threat_reports()",
          "EXECUTE ON FUNCTION staff.claim_threat_report_alerts(integer)",
          "EXECUTE ON FUNCTION staff.complete_threat_report_alert(uuid,uuid,boolean)",
          "EXECUTE ON FUNCTION staff.claim_team_limit_notices(integer)",
          "EXECUTE ON FUNCTION staff.complete_team_limit_notice(uuid,uuid,boolean)",
          "EXECUTE ON FUNCTION staff.team_limit_notice_user(uuid,uuid)",
          "EXECUTE ON FUNCTION staff.claim_allowance_notices(integer)",
          "EXECUTE ON FUNCTION staff.complete_allowance_notice(uuid,uuid,boolean)",
          "EXECUTE ON FUNCTION staff.allowance_notice_user(uuid,uuid)",
          "EXECUTE ON FUNCTION staff.claim_public_review_notices(integer)",
          "EXECUTE ON FUNCTION staff.complete_public_review_notice(uuid,uuid,boolean)",
          "EXECUTE ON FUNCTION staff.public_review_notice_user(uuid,uuid)",
          "EXECUTE ON FUNCTION staff.claim_public_flag_notices(integer)",
          "EXECUTE ON FUNCTION staff.complete_public_flag_notice(uuid,uuid,boolean)",
          "EXECUTE ON FUNCTION staff.public_flag_notice_user(uuid,uuid)",
          "EXECUTE ON FUNCTION staff.claim_alert_delivery(integer)",
          "EXECUTE ON FUNCTION staff.read_alert_key_mapping(uuid,uuid)",
          "EXECUTE ON FUNCTION staff.settle_alert_delivery(uuid,uuid,text,text)",
          "EXECUTE ON FUNCTION staff.read_alert_delivery_status()",
          "EXECUTE ON FUNCTION staff.read_target_invitation_channel(uuid,uuid,uuid,uuid,uuid)",
          "EXECUTE ON FUNCTION identity.purge_expired_authentication_risk_signals(integer)",
          "EXECUTE ON FUNCTION serve.purge_expired_synthesis_check_removal_notices()",
          "EXECUTE ON FUNCTION identity.settle_public_flag(uuid,text,text,text,text,integer,integer,numeric)",
          "EXECUTE ON FUNCTION staff.\"grant\"(jsonb,uuid,jsonb,uuid,text[],uuid,jsonb,jsonb)",
          "EXECUTE ON FUNCTION staff.accept(uuid,uuid,uuid,uuid,jsonb,jsonb)",
          "EXECUTE ON FUNCTION staff.authorize_action(jsonb,text)",
          "EXECUTE ON FUNCTION staff.begin_owned_webauthn(uuid,uuid,text,text,text,text,text,text,uuid,jsonb,jsonb,jsonb)",
          "EXECUTE ON FUNCTION staff.read_owned_webauthn_challenge(uuid,uuid,text,text,jsonb,jsonb,jsonb)",
          "EXECUTE ON FUNCTION staff.fail_owned_webauthn(uuid,uuid,uuid)",
          "EXECUTE ON FUNCTION staff.complete_owned_webauthn_registration(uuid,uuid,uuid,uuid,uuid,text,text,bigint,jsonb,text[],jsonb)",
          "EXECUTE ON FUNCTION staff.complete_owned_webauthn_assertion(uuid,uuid,uuid,text,bigint,text,text,text,jsonb,jsonb,jsonb,text,text)",
          "EXECUTE ON FUNCTION identity.staff_read_owned_webauthn_key(uuid,uuid,uuid,text)",
          "EXECUTE ON FUNCTION staff.read_alert_user_mapping(uuid)",
          "EXECUTE ON FUNCTION ledger.record_language_check_spend(uuid,text,date,bigint,bigint,bigint)",
          "EXECUTE ON FUNCTION ledger.record_question_check_spend(uuid,text,date,bigint,bigint,bigint)",
          "EXECUTE ON FUNCTION identity.record_ask_clarify_charge(uuid,uuid,uuid,uuid,text,date,bigint,bigint,bigint)",
          "EXECUTE ON FUNCTION identity.consume_recovery_code_with_audit(uuid,uuid,text,timestamptz,jsonb)",
          "EXECUTE ON FUNCTION core.record_provider_probe(uuid,text,text,text,text,text,timestamptz)",
          "INSERT ON ledger.model_spend",
          "INSERT ON ledger.model_spend_hold",
          "INSERT ON ledger.model_spend_reservation",
          "UPDATE ON ledger.sequence_allocator"
        ]
      },
      {
        roleName: "debateai_authorization_runtime",
        source: "migrations/0171_security_review_hardening.sql",
        revokes: [
          "EXECUTE ON FUNCTION identity.claim_consumer_security_notices(integer)",
          "EXECUTE ON FUNCTION identity.read_consumer_security_notice(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.ack_consumer_security_notice(uuid,uuid)",
          "EXECUTE ON FUNCTION identity.fail_consumer_security_notice(uuid,uuid,text)",
          "EXECUTE ON FUNCTION identity.read_consumer_passkey_credential(text,text,text)",
          "EXECUTE ON FUNCTION identity.complete_consumer_passkey_login(jsonb,jsonb)",
          "EXECUTE ON FUNCTION identity.read_consumer_recovery_proof(text,integer)",
          "EXECUTE ON FUNCTION identity.prove_consumer_recovery(jsonb,jsonb)"
        ]
      },
      {
        roleName: "debateai_runtime",
        source: "migrations/0172_moderation_notice_fixes.sql",
        revokes: [
          "EXECUTE ON FUNCTION staff.public_review_act_grounded(jsonb,uuid,jsonb,jsonb,jsonb,jsonb,jsonb)"
        ]
      },
      {
        roleName: "debateai_runtime",
        source: "migrations/0174_public_review_ungrounded_door.sql",
        revokes: [
          "EXECUTE ON FUNCTION staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb)"
        ]
      },
      {
        roleName: "debateai_rls_all_accounts",
        source: "migrations/0265_private_copy_closed_pages.sql",
        revokes: ["EXECUTE ON FUNCTION held_copy.take_down(uuid)"]
      },
      {
        roleName: "debateai_billing_runtime",
        source: "migrations/0266_private_copy_review_revision.sql",
        revokes: ["EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)"]
      }
    ]);
    expect(manifest.deploymentObligations.map(({ id, ownerTicket }) => ({ id, ownerTicket })))
      .toEqual([
        { id: "CREDENTIAL_MATERIAL_PAIRWISE_DISTINCT", ownerTicket: "P3-02" },
        { id: "JIT_HUMAN_CREDENTIAL_HAS_BOUNDED_EXPIRY", ownerTicket: "P3-02" },
        { id: "SAME_ENVIRONMENT_KEY_ACROSS_COMPONENTS_USES_DISTINCT_CREDENTIALS", ownerTicket: "P3-02" },
        { id: "STAFF_INDEPENDENT_ACK_AND_ROOT_PUBLICATION", ownerTicket: "P3-02" },
        { id: "OWNER_RECOVERY_ROOT_CUSTODY_AND_REPLACEMENT_ONLY", ownerTicket: "P3-02" },
        { id: "INTERNAL_ALLOWANCE_EXPLICIT_FINITE_SEALED_SELECTION", ownerTicket: "P3-02" }
      ]);
    expect(manifest.deploymentObligations.every(({ requiredEvidence }) =>
      requiredEvidence.trim().length > 0)).toBe(true);
    expect(manifest.invariants).toEqual([
      "NO_LONG_LIVED_SUPERUSER_CREDENTIAL",
      "SERVICE_ROLE_NAMES_PAIRWISE_DISTINCT",
      "SERVICE_PRINCIPALS_OWN_NO_DEBATEAI_DATABASE_OR_SCHEMA",
      "DIRECT_MEMBERSHIPS_EXACT_NO_GRANT_OPTION",
      "NO_SERVICE_TO_SERVICE_MEMBERSHIP",
      "NO_PREDEFINED_PG_ROLE_MEMBERSHIP_EXCEPT_OBSERVATION_AGENT_PG_MONITOR",
      "AUTHORIZATION_EFFECTIVE_MEMBERSHIP_IS_AUTHORIZATION_PLUS_RUNTIME_ONLY",
      // Row-level security S01 (DECISIONS D48, V-10's default): the API PROCESS holds billing, through api-runtime and
      // api-system; the runner and scheduler logins still hold none of it.
      "BILLING_CAPABILITY_HELD_BY_API_PROCESS_ONLY",
      // Migration 0094: legal.acceptance, the legal retention purge, sign-up with consent and the country-gate
      // audit sit on debateai_billing_runtime too, not on the shared debateai_runtime.
      "LEGAL_ACCEPTANCE_SIGN_UP_AND_COUNTRY_GATE_WRITES_HELD_BY_API_PROCESS_ONLY",
      "PRODUCTION_EVALUATOR_DEV_MENU_FORBIDDEN"
    ]);
    // Go-live row 41: runner-runtime and scheduler-liveness hold debateai_runtime, which since 0093 writes
    // nothing in billing; the billing role is the API process's alone (api-runtime and, since row-level security
    // S01, api-system: DECISIONS D48), so only the API writes billing rows.
    expect(manifest.principals
      .filter(({ effectiveMemberships }) => effectiveMemberships.includes("debateai_billing_runtime"))
      .map(({ id }) => id)).toEqual(["api-runtime", "api-system"]);
  });

  it("maps the manifest to current migrations and executable connection seams without inventing completion", async () => {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
    const migrationPaths = (await readdir("migrations"))
      .filter((path) => path.endsWith(".sql"))
      .sort()
      .map((path) => `migrations/${path}`);
    const [
      migrations,
      runtimeEnvironment,
      apiMain,
      runnerMain,
      schedulerCli,
      observationMain,
      membershipProvisioner
    ] = await Promise.all([
      Promise.all(migrationPaths.map((path) => readFile(path, "utf8")))
        .then((sources) => sources.join("\n")),
      readFile("packages/register/src/runtime-environment.ts", "utf8"),
      readFile("apps/api/src/main.ts", "utf8"),
      readFile("apps/runner/src/main.ts", "utf8"),
      readFile("apps/scheduler/src/cli.ts", "utf8"),
      readFile("apps/observation-agent/src/main.ts", "utf8"),
      readFile("apps/runner/src/dev-database-principals.ts", "utf8")
    ]);

    const literalCreatedRoles = [...migrations.matchAll(
      /\bCREATE\s+ROLE\s+"?(debateai_[a-z0-9_]+)"?/giu
    )].map(([, role]) => role!);
    const dynamicallyCreatedObsRoles = [...migrations.matchAll(
      /\('(debateai_[a-z0-9_]+)',\s*'debateai\.[a-z0-9_.]+_password'\)/giu
    )].map(([, role]) => role!);
    const directDynamicRoles = [...migrations.matchAll(
      /format\(\s*'CREATE\s+ROLE\s+%I[^']*'\s*,\s*'(debateai_[a-z0-9_]+)'/giu
    )].map(([, role]) => role!);
    const createRoleSiteCount = [...migrations.matchAll(/\bCREATE\s+ROLE\b/giu)].length;
    expect(createRoleSiteCount).toBe(literalCreatedRoles.length + 1);
    const sourceCreatedRoles = [...new Set([
      ...literalCreatedRoles, ...dynamicallyCreatedObsRoles, ...directDynamicRoles
    ])].sort();
    const manifestMigrationRoles = [
      ...manifest.capabilityRoles.map(({ roleName }) => roleName),
      ...manifest.ownershipRoles.map(({ roleName }) => roleName),
      ...manifest.retiredCapabilityRoles.map(({roleName})=>roleName),
      ...manifest.principals
        .map(({ roleName }) => roleName)
        .filter((roleName) => /^(?:debateai_obs_(?:writer|listener|watchdog|human)|debateai_observation_agent|debateai_observation_threshold_operator|debateai_prod_staff_recovery)$/u.test(roleName))
    ].sort();
    expect(sourceCreatedRoles).toEqual([...manifestMigrationRoles,...externalRecoveryRoles,...peerReadinessRoles,...sideBySideReleaseRoles].sort());
    expect(manifest.retiredCapabilityRoles).toEqual([{roleName:"debateai_password_recovery_runtime",login:false,inherit:false,directMemberships:[],status:"RETIRED_BY_0104",reason:expect.any(String)}]);

    const sourceDatabaseKeys = [...new Set([
      ...`${runtimeEnvironment}\n${observationMain}`.matchAll(
        /\b(?:[A-Z][A-Z0-9_]*_)?DATABASE_URL\b/gu
      )
    ].map(([key]) => key))].sort();
    const allConnectionPurposes = [
      ...manifest.principals.flatMap(({ connectionPurposes }) => connectionPurposes),
      ...manifest.developmentOnlyPrincipalBindings,
      ...manifest.unboundConnectionPurposes
    ];
    const executableBindings = [
      "WIRED", "WIRED_WHEN_ENABLED", "DEVELOPMENT_ONLY", "DEVELOPMENT_ONLY_UNBOUND"
    ];
    const executableManifestKeys = [...new Set(allConnectionPurposes
      .filter(({ binding }) => executableBindings.includes(binding))
      .map(({ environmentKey }) => environmentKey)
      .filter((key): key is string => key !== null))].sort();
    expect(sourceDatabaseKeys).toEqual(executableManifestKeys);

    const appSourceRoots = [
      "apps/api/src",
      "apps/runner/src",
      "apps/scheduler/src",
      // The owner's billing tools that open the API's own pool (N22's NETOPIA recording). Only this folder: the other
      // tools/ folders (orphan-audit among them) hold node_modules.
      "tools/billing"
    ];
    const appSourcePaths = (await Promise.all(appSourceRoots.map(async (root) =>
      (await readdir(root, { recursive: true }))
        .filter((path) => path.endsWith(".ts"))
        .map((path) => `${root}/${path}`)))).flat()
      .concat("apps/observation-agent/src/main.ts");
    const sourceConnectionPairs: string[] = [];
    for (const sourceFile of appSourcePaths) {
      const source = await readFile(sourceFile, "utf8");
      // `openBillingOperatorPool(` (apps/api/src/billing/operator-connection.ts) wraps createPool for
      // the owner's billing commands, which pass it the URL they name.
      if (!source.includes("createPool") && !source.includes("new pg.Pool")
        && !source.includes("openBillingOperatorPool(")) continue;
      for (const [environmentKey] of source.matchAll(
        /\b(?:[A-Z][A-Z0-9_]*_)?DATABASE_URL\b/gu
      )) sourceConnectionPairs.push(`${sourceFile}::${environmentKey}`);
    }
    const manifestConnectionPairs = allConnectionPurposes
      .filter(({ binding }) => executableBindings.includes(binding))
      .filter(({ environmentKey }) => environmentKey !== null)
      .map(({ sourceFile, environmentKey }) => `${String(sourceFile)}::${String(environmentKey)}`);
    expect([...new Set(sourceConnectionPairs)].sort())
      .toEqual([...new Set(manifestConnectionPairs)].sort());

    // Connection budget (2026-10-10): every pool now names its row of
    // packages/db/src/pool-budget.ts; the principal each one opens is unchanged.
    expect(apiMain).toContain("createPool(environment.DATABASE_URL, API_DATABASE_POOLS.runtime)");
    expect(apiMain).toContain("createPool(environment.CONTENT_PROVISION_DATABASE_URL, API_DATABASE_POOLS.contentProvision)");
    expect(apiMain).toContain("createPool(environment.ERASURE_DATABASE_URL, API_DATABASE_POOLS.erasure)");
    expect(apiMain).toContain("createPool(environment.DATA_EXPORT_DATABASE_URL!, API_DATABASE_POOLS.dataExport)");
    expect(apiMain).toContain("createPool(environment.AUTHORIZATION_DATABASE_URL!, API_DATABASE_POOLS.authorization)");
    expect(apiMain).toContain("createPool(environment.PUBLICATION_CLEANUP_DATABASE_URL!, API_DATABASE_POOLS.publicationCleanup)");
    expect(apiMain).toContain("createPool(environment.SUPPORT_DATABASE_URL, API_DATABASE_POOLS.support)");
    expect(apiMain).toContain("createPool(environment.EVALUATOR_DEV_MENU_DATABASE_URL!, API_DATABASE_POOLS.evaluatorDevMenu)");
    expect(runnerMain).toContain("createPool(environment.DATABASE_URL, RUNNER_DATABASE_POOLS.runtime)");
    expect(schedulerCli).toContain("REPLAY_SELF_TEST_DATABASE_URL");
    expect(schedulerCli).toContain("LIVENESS_DATABASE_URL");
    expect(schedulerCli).toContain("SETTLEMENT_DATABASE_URL");
    expect(observationMain).toContain(
      "connectionString: environment.OBSERVATION_DATABASE_URL"
    );
    expect(runtimeEnvironment).toContain(
      'environment.EVALUATOR_DEV_MENU_ENABLED === "true" && environment.NODE_ENV !== "development"'
    );
    expect(membershipProvisioner).toContain("WITH INHERIT TRUE, SET TRUE");

    expect(migrations).toContain("GRANT USAGE ON SCHEMA register TO debateai_evaluator_api");
    expect(migrations).toContain(
      "GRANT SELECT ON register.register_row,register.register_version TO debateai_evaluator_api"
    );
    expect(migrations).toContain("GRANT USAGE ON SCHEMA ledger TO debateai_evaluator_api");
    expect(migrations).toContain(
      "GRANT SELECT, UPDATE ON ledger.sequence_allocator TO debateai_evaluator_api"
    );
    expect(migrations).toContain(
      "GRANT EXECUTE ON FUNCTION ledger.allocate_sequence() TO debateai_evaluator_api"
    );
    const sourceEvaluatorCrossSchemaGrants = [...migrations.matchAll(
      /\bGRANT\s+[\s\S]*?;/giu
    )].map(([statement]) => statement.replace(/\s+/gu, " ").trim())
      .filter((statement) => {
        if (!/\bTO\s+[^;]*\bdebateai_evaluator_api\b/iu.test(statement)) return false;
        const qualifiedSchemas = [...statement.matchAll(
          /\b([a-z_][a-z0-9_]*)\./gu
        )].map(([, schema]) => schema!);
        const schemaList = statement.match(/\bON\s+SCHEMA\s+(.+?)\s+TO\b/iu)?.[1]
          ?.split(",").map((schema) => schema.trim()) ?? [];
        return [...qualifiedSchemas, ...schemaList]
          .some((schema) => schema !== "evaluator");
      })
      .sort();
    const manifestEvaluatorCrossSchemaGrants = manifest.privilegeDisclosures
      .filter(({ roleName }) => roleName === "debateai_evaluator_api")
      .flatMap(({ roleName, grants }) => grants.map((grant) =>
        `GRANT ${grant} TO ${roleName};`))
      .sort();
    expect(sourceEvaluatorCrossSchemaGrants).toEqual(manifestEvaluatorCrossSchemaGrants);
    expect(migrations).toContain("CREATE ROLE debateai_erasure_runtime NOLOGIN NOINHERIT");
    expect(migrations).toContain("CREATE ROLE debateai_data_export_worker NOLOGIN NOINHERIT");
    expect(migrations).toContain("CREATE ROLE debateai_publication_cleanup NOLOGIN NOINHERIT");
    expect(migrations).toContain("CREATE ROLE debateai_content_provision NOLOGIN NOINHERIT");

    expect(runtimeEnvironment).not.toContain("EVALUATOR_WORKER_DATABASE_URL");
    expect(runtimeEnvironment).not.toContain("EVALUATOR_API_DATABASE_URL");
    expect(runtimeEnvironment).not.toContain("EVALUATOR_READER_DATABASE_URL");
    expect(runtimeEnvironment).not.toContain("OBS_WRITER_DATABASE_URL");
    expect(runtimeEnvironment).not.toContain("OBS_LISTENER_DATABASE_URL");
    expect(runtimeEnvironment).not.toContain("OBS_WATCHDOG_DATABASE_URL");
    const sourceSchemas = [...new Set([...migrations.matchAll(
      /\bCREATE\s+SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_]+)/giu
    )].map(([, schema]) => schema!))].sort();
    const manifestSchemas = [...new Set([
      ...manifest.principals.flatMap(({ ownsSchemas }) => ownsSchemas),
      ...manifest.ownershipRoles.flatMap(({ ownsSchemas }) => ownsSchemas)
    ])].sort();
    expect(sourceSchemas).toEqual(manifestSchemas);
    expect(migrations.replace(/\s+/gu, " ")).toContain(
      "CREATE SCHEMA IF NOT EXISTS evaluator AUTHORIZATION debateai_evaluator_ddl"
    );
    expect(migrations.replace(/\s+/gu, " ")).toContain(
      "ALTER VIEW obs.run_correlation_v OWNER TO debateai_obs_view_owner"
    );

    // V-29: the net predefined-role grants across all migrations are exactly the ones
    // the manifest declares — on ownership roles only, never on a principal. GRANT and
    // REVOKE statements are replayed in migration order (`migrations` is the sorted
    // files joined in order, the order migrate() applies them), so a re-grant after a
    // revoke stays visible. 0059's pg_monitor grant is revoked by 0068.
    const netPredefined = new Set<string>();
    const revokedPredefinedInOrder: string[] = [];
    for (const [, verb, grantedRole, memberRole] of migrations.matchAll(
      /\b(GRANT|REVOKE)\s+(pg_[a-z_]+)\s+(?:TO|FROM)\s+(debateai_[a-z0-9_]+)\b/giu
    )) {
      const pair = `${memberRole!}:${grantedRole!}`;
      if (verb!.toUpperCase() === "GRANT") {
        netPredefined.add(pair);
      } else {
        netPredefined.delete(pair);
        revokedPredefinedInOrder.push(pair);
      }
    }
    const netPredefinedGrants = [...netPredefined].sort();
    const declaredPredefinedGrants = [
      ...manifest.ownershipRoles.flatMap(({ roleName, directMemberships }) =>
        directMemberships.map((granted) => `${roleName}:${granted}`)),
      ...manifest.principals.flatMap(({ roleName, directMemberships }) =>
        directMemberships.map((granted) => `${roleName}:${granted}`))
    ].filter((pair) => pair.includes(":pg_")).sort();
    expect(netPredefinedGrants).toEqual(declaredPredefinedGrants);
    expect(netPredefinedGrants).toEqual(["debateai_obs_stats_owner:pg_read_all_stats"]);
    expect(revokedPredefinedInOrder).toEqual(["debateai_observation_agent:pg_monitor"]);
    expect(migrations.replace(/\s+/gu, " ")).toContain(
      "ALTER FUNCTION obs.postgres_capacity(double precision,double precision) OWNER TO debateai_obs_stats_owner"
    );
    expect(manifest.status).toBe("MIXED_PROVISIONING_STATE");
  });
  it('pins the independent Owner ceremony lifecycle to only enumerated JIT definers',async()=>{
    const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
    expect(manifest.independentOwnerRecovery).toEqual({version:1,loginRole:'debateai_prod_staff_recovery',capabilityRole:'debateai_staff_recovery',maximumLifetimeSeconds:300,defaultPassword:'NULL',defaultValidUntil:'-infinity',exportReusableUrl:false,executeFunctions:['staff.prepare_owner_command','staff.install_owner_recovery_generation','staff.prepare_owner_command_v2','staff.read_owner_command','staff.read_owner_receipts','staff.read_owner_alert_metadata','staff.authorize_owner_alert_operation','staff.read_committed_owner_operation','staff.commit_owner_command','staff.publish_independent_alert_readiness','staff.revoke_independent_alert_readiness','staff.arm_rekey']});
  });

  it('rejects mixed Owner recovery grants before accepting credential material or touching SQL',async()=>{
    const {provisionProductionDatabasePrincipals}=await import('../../apps/runner/src/production-database-principals.js');
    const manifest=JSON.parse(await readFile(manifestPath,'utf8'));manifest.independentOwnerRecovery={version:1,loginRole:'debateai_prod_staff_recovery',capabilityRole:'debateai_staff_recovery',maximumLifetimeSeconds:300,defaultPassword:'NULL',defaultValidUntil:'-infinity',exportReusableUrl:false,executeFunctions:['staff.commit_owner_command','staff.authorize_action']};
    const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),root=await mkdtemp(join(tmpdir(),'task6-p3-'));try{await expect(provisionProductionDatabasePrincipals({adminPool:{} as import('@debateai/db').Pool,adminDatabaseUrl:'postgresql://synthetic:fixture@127.0.0.1/synthetic',manifest,credentialEnvelope:{},supportConfigCredentialFilePath:join(root,'unused-output')})).rejects.toThrow('PRODUCTION_DATABASE_PRINCIPAL_MANIFEST_INVALID');}finally{await rm(root,{recursive:true,force:true});}
  });

});

it("discloses exactly the reviewed additive funding grants without other principals or selector writes", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0092_internal_funded_allowance.sql", "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+ TO (?:debateai_runtime|debateai_staff_security_owner);$/gm)]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0092_internal_funded_allowance.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(declared.some(grant => /(?:INSERT|UPDATE|DELETE).*funding_policy_selection/u.test(grant))).toBe(false);
});

it("discloses exactly 0123's grants to the runtime, the API's billing role and the funding owner (side-by-side §4, §9)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0123_side_by_side_releases.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime";
  // Every GRANT line of 0123 naming one of the three roles, as the 0092 test scans 0092: a grant naming one of them
  // beside another grantee would escape the exact pattern, so none may.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0123_side_by_side_releases.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // §3 two release readers, §4 the waiting view and the API's three re-admission grants (record and resolve
  // supersessions, list the unstarted re-admissions: C11 review), §6-§7 seven funding EXECUTEs, §7 the waiver's two
  // table grants. The append-only tables are never writable beyond INSERT.
  expect(declared).toHaveLength(15);
  expect(declared.some(grant => /\b(?:UPDATE|DELETE|TRUNCATE)\b/u.test(grant))).toBe(false);
});

it("discloses exactly 0124's grants to the runtime and the API's billing role (side-by-side §13, D8)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0124_settings_activation.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime";
  // As for 0123: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0124_settings_activation.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The pointer reader for the API's role; the two pass readers for the runtime. Nothing else, and no table grant.
  expect(declared).toHaveLength(2);
  expect(declared.some(grant => /\bON register\.settings_/u.test(grant))).toBe(false);
});

it("discloses exactly 0188's grants to the request logins: the Owner's list and door to the API's billing role, and nothing to the runtime", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0188_recovery_permit.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_billing_runtime|debateai_rls_all_accounts";
  // As for 0186: every GRANT statement naming one of the disclosed roles is one line and names that role alone.
  const statements = [...sql.matchAll(/^GRANT [^;]+;$/gm)].map(([statement]) => statement.replace(/\s+/gu, " ").trim());
  expect(statements.filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
    && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = statements.filter(statement => new RegExp(` TO (?:${disclosed});$`, "u").test(statement))
    .flatMap(statement => { const [, functions, role] = /^GRANT EXECUTE ON FUNCTION (.+) TO ([a-z_]+);$/u.exec(statement)!;
      return functions!.split(/,(?=[a-z_]+\.)/u).map(name => `GRANT EXECUTE ON FUNCTION ${name} TO ${role};`); }).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0188_recovery_permit.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions, no table grant: the four tables are no login's, and the person's steps go to the email route's role alone.
  expect(declared).toHaveLength(2);
  expect(declared.every(grant => grant.endsWith(" TO debateai_billing_runtime;"))).toBe(true);
  expect(statements.some(statement => /\bON (?:identity|staff)\.recovery_permit\w*\b(?!\()/u.test(statement))).toBe(false);
  expect(statements.filter(statement => /identity\.recovery_permit_(?:prepare|start|request|finish|cancel|claim_notice|expire)\b/u.test(statement))
    .every(statement => statement.endsWith(" TO debateai_mfa_recovery_runtime;"))).toBe(true);
});

it("discloses exactly 0186's grants: the preview buyers' three to the API's billing role, the audit page beside 0150's to the runtime", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0186_preview_buyers.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_rls_all_accounts";
  // As for 0124: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0186_preview_buyers.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Four functions, no table grant: the table is no login's.
  expect(declared).toHaveLength(4);
  expect(declared.some(grant => /\bON staff\.preview_buyer_event\b/u.test(grant))).toBe(false);
});

it("discloses exactly 0187's grant: the passkey sign-in's list of the bound account's own passkeys, to the cross-account marker alone", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0187_passkey_allow_credentials.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts";
  // As for 0186: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0187_passkey_allow_credentials.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the marker's alone: no request role, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.read_consumer_passkey_allow_credentials(text,text) TO debateai_rls_all_accounts;"]);
});

it("discloses exactly 0189's grant: whether the publication check kept a Free debate private, to the API's billing role alone", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0189_free_debate_refused_by_check.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts";
  // As for 0187: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0189_free_debate_refused_by_check.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the billing role's alone (as 0171's identity.read_run_is_dig): no runtime, no marker, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.read_free_debate_refused_by_check(uuid,uuid) TO debateai_billing_runtime;"]);
});

it("discloses exactly 0190's grants: the takedown and the Free list read from a place, to the cross-account marker alone", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0190_check_deletes_public_debate.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime";
  // As for 0189: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0190_check_deletes_public_debate.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions, the marker's alone (as 0171's Free publish and list); nothing for the erasure login, whose functions the release
  // before counts at its start; the page's closing is granted only to the takedown's owner, inside the step's DO block.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION core.take_down_check_deleted_debates(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_free_debates_to_publish_after(integer,timestamptz,uuid) TO debateai_rls_all_accounts;"
  ]);
});

it("discloses exactly 0192's grant: the sign-up country of the request's own account, to the API's billing role alone", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0192_registration_country_read.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime";
  // As for 0189: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0192_registration_country_read.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the billing role's alone: no runtime, no marker, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.read_registration_country(uuid) TO debateai_billing_runtime;"]);
});

it("discloses exactly 0193's grant: the sign-in return that connects Google by itself, to the API's authorization role alone", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0193_google_return_connects_account.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime";
  // As for 0189: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0193_google_return_connects_account.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the authorization role's alone (as the function it supersedes): no runtime, no billing role, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.finish_social_callback_v3(jsonb,jsonb) TO debateai_authorization_runtime;"]);
});

it("discloses exactly 0202's grant: the card's state, to the API's billing role alone", async () => {
  const SOURCE = "migrations/0202_public_card_dig.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0195: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the billing role's alone: no runtime, no marker, no export worker, no erasure login, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.read_public_card_state(uuid,text) TO debateai_billing_runtime;"]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(1);
});

it("discloses exactly 0203's grants: the two session lookups without the browser line, to the API's authorization role alone", async () => {
  const SOURCE = "migrations/0203_session_survives_browser_line_change.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0202: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions, the authorization role's alone (as the two they supersede): no runtime, no billing role, no marker, no table grant.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.authenticate_account_erasure_status_session_v2(text,timestamptz) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.authenticate_session_t9_v2(text,timestamptz,timestamptz) TO debateai_authorization_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
});

it("discloses exactly 0207's grants: the basis writer to the cross-account marker, the two reads to the staff owner, the Owner's two doors to the API's billing role", async () => {
  const SOURCE = "migrations/0207_ai_cost.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0204: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Five functions and no table grant: the new table is no login's.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_debate(uuid) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_span(integer,integer) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION ledger.record_spend_basis(uuid,bigint,text) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_cost(jsonb,text,integer,integer) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_cost_debate(jsonb,text,uuid) TO debateai_billing_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(5);
});

it("discloses exactly 0204's grant: what the person's own lists need, to the request login's runtime role alone", async () => {
  const SOURCE = "migrations/0204_own_list_totals.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0202: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, debateai_runtime's alone, as 0132's and 0133's run-keyed readers: no marker, no export worker, no erasure login, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.read_own_run_totals(uuid,uuid[]) TO debateai_runtime;"]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(1);
});

it("discloses exactly 0206's grants: the runner's refusal to the marker, a refusal's reason to the billing role, a page's report outcomes to the runtime role", async () => {
  const SOURCE = "migrations/0206_refusal_reasons_and_report_reservation.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0204: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Five functions, each one role's: no table grant, no export worker, no erasure login, no staff role.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.read_free_debate_refusal(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_own_dig_refusals(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_own_public_report_refusals(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_public_debate_report_outcomes(uuid) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.settle_public_contribution_refused(uuid,uuid,text) TO debateai_rls_all_accounts;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(5);
});

it("discloses exactly 0195's grant: where each report on a public debate stands, to the API's billing role alone", async () => {
  const SOURCE = "migrations/0195_public_report_states.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0194: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the billing role's alone: no runtime, no marker, no export worker, no erasure login, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.read_public_report_states(uuid,uuid) TO debateai_billing_runtime;"]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(1);
});

it("discloses exactly 0199's grants: the grant after a sign-in and the sign-in methods' reader, to the API's authorization login alone", async () => {
  const SOURCE = "migrations/0199_passkey_after_sign_in.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0198: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two grants, both to the authorization login; no table grant, nothing to the runtime role, the marker or the erasure login.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.grant_passkey_after_sign_in(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v2(jsonb) TO debateai_authorization_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
});

it("discloses exactly 0201's grants: the new passkey's steps to the API's authorization login, the mail worker to the marker, the export reader to the export worker", async () => {
  const SOURCE = "migrations/0201_new_passkey_wait.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // Every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Function grants only: no table grant, nothing to the runtime role or the erasure login.
  expect(declared).toHaveLength(19);
  expect(declared.filter(statement => statement.endsWith(" TO debateai_authorization_runtime;"))).toHaveLength(15);
  expect(declared.filter(statement => statement.endsWith(" TO debateai_rls_all_accounts;"))).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.claim_email_sign_in_mail_v2(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.finish_email_sign_in_mail_v2(uuid,uuid,boolean,integer,integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.prune_email_sign_in_v2(integer) TO debateai_rls_all_accounts;"
  ]);
  expect(declared.filter(statement => statement.endsWith(" TO debateai_data_export_worker;"))).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_new_passkeys(uuid,uuid) TO debateai_data_export_worker;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(19);
  expect(sql).not.toMatch(/^GRANT (?!EXECUTE ON FUNCTION )/mu);
});

it("discloses exactly 0200's grants: the emailed code's sign-in, switch and confirmation to the API's authorization login, the worker to the marker, the export reader to the export worker", async () => {
  const SOURCE = "migrations/0200_emailed_sign_in_code.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // Every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Function grants only: no table grant, nothing to the runtime role or the erasure login.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.begin_email_codes_step_up(jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.claim_email_sign_in_mail(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.complete_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.complete_consumer_passkey_login_v2(jsonb,jsonb) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.complete_email_code_login(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.complete_email_codes_step_up(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.complete_recovery_enrollment_v2(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.complete_recovery_login_v2(uuid,uuid,text,uuid,uuid,text,text,uuid,text,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.complete_secure_totp_enrollment_v2(jsonb,jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.complete_social_login_v2(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.complete_totp_login_v2(uuid,uuid,text,uuid,uuid,text,text,bigint,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.create_login_challenge_v2(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.prune_email_sign_in(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_consumer_auth_methods_v3(jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_email_sign_in(uuid,uuid) TO debateai_data_export_worker;",
    "GRANT EXECUTE ON FUNCTION identity.read_email_code_challenge(jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_secure_login_identity_v2(bytea) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.request_email_sign_in_code(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.rotate_email_codes_step_up(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.switch_off_email_codes(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.switch_on_email_codes(jsonb,jsonb) TO debateai_authorization_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(22);
  expect(sql).not.toMatch(/^GRANT (?!EXECUTE ON FUNCTION )/mu);
});

it("discloses exactly 0198's grants: the wish to the API's billing role, the mail sweep to the cross-account marker, the export reader to the export worker", async () => {
  const SOURCE = "migrations/0198_report_mail_wish.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0194: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Five grants, no table grant, nothing to the runtime role or the erasure login, and the version's state is nobody's to call.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.claim_report_mail_wishes(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.complete_report_mail_wish(uuid,uuid,text) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_report_mail_wishes(uuid,uuid) TO debateai_data_export_worker;",
    "GRANT EXECUTE ON FUNCTION identity.read_report_mail_wish(uuid,uuid) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.wish_report_mail(uuid,uuid,uuid,integer,text) TO debateai_billing_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(5);
  expect(sql).not.toMatch(/GRANT[^;]*report_mail_wish_state/u);
});

it("discloses exactly 0194's grants: the vote, its withdrawal and the own-votes read to the API's billing role, the count and the sweep to the cross-account marker, the export reader to the export worker", async () => {
  const SOURCE = "migrations/0194_public_debate_upvotes.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0192: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.cast_public_debate_upvote(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.delete_gone_public_debate_upvotes(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_public_debate_upvotes(uuid,uuid) TO debateai_data_export_worker;",
    "GRANT EXECUTE ON FUNCTION identity.read_own_public_debate_upvotes(uuid,uuid[]) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_public_debate_upvote_counts(uuid[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.withdraw_public_debate_upvote(uuid,uuid) TO debateai_billing_runtime;"
  ]);
  // Six GRANT lines in the whole file, every one disclosed; nothing for the erasure login, whose functions the API counts at its start.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(6);
  expect(sql).not.toMatch(/^GRANT [^\n]+ TO debateai_erasure_runtime;$/mu);
  // Four entries, by what each grant is for: the request's three, the list's count, the export, the timer's sweep.
  expect(manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE).map(entry => entry.roleName))
    .toEqual(["debateai_billing_runtime", "debateai_rls_all_accounts", "debateai_data_export_worker", "debateai_rls_all_accounts"]);
});

it("discloses exactly 0125's grants to the API's billing role and the export worker (italy-clause-approval S01)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0125_italy_specific_approval.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  // As for 0123 and 0124: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0125_italy_specific_approval.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The sign-up writer for the API's role; the export reader v2 for the worker. Nothing else, and no table grant.
  expect(declared).toHaveLength(2);
  expect(declared.some(grant => /\bON legal\./u.test(grant))).toBe(false);
});

it("discloses exactly 0131's grants to the API's own role and the export worker (V4 account memory)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0131_v4_account_memory.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  // As for 0125: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0131_v4_account_memory.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Six API functions for the API's role, the export reader for the worker; nothing for the shared runtime, no table grant.
  expect(declared).toHaveLength(7);
  expect(declared.some(grant => / TO debateai_runtime;$/u.test(grant))).toBe(false);
  expect(declared.some(grant => !/^GRANT EXECUTE ON FUNCTION /u.test(grant))).toBe(false);
});

it("discloses exactly 0132's grants to the runtime role, the API's own role and the export worker (Perplexity plan W1-3)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0132_web_evidence.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0132_web_evidence.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Function grants only: no role holds a table right on these tables.
  expect(declared).toHaveLength(11);
  expect(declared.some(grant => !/^GRANT EXECUTE ON FUNCTION /u.test(grant))).toBe(false);
});

it("discloses exactly 0133's grants to the runtime role, the API's own role and the export worker (Perplexity plan W1-3)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0133_investigations.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0133_investigations.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Function grants only: no role holds a table right on these tables.
  expect(declared).toHaveLength(12);
  expect(declared.some(grant => !/^GRANT EXECUTE ON FUNCTION /u.test(grant))).toBe(false);
});

it("discloses exactly 0134's grants to the runtime role, the API's own role and the export worker (dig-model revision W2-8)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0134_dig_model_and_month_pause.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0134_dig_model_and_month_pause.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Function grants only: no role holds a table right on these tables.
  expect(declared).toHaveLength(17);
  expect(declared.some(grant => !/^GRANT EXECUTE ON FUNCTION /u.test(grant))).toBe(false);
});

it("discloses exactly 0135's grants to the runtime role, the API's own role and the export worker (dig-model revision W3-7)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0135_dig_picks.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0135_dig_picks.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Function grants only: no role holds a table right on these tables. Six GRANT lines; the erasure role's one (the
  // deletion) is not a disclosed principal here, as 0134's.
  expect(declared).toHaveLength(5);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(6);
  expect(sql).toMatch(/^GRANT EXECUTE ON FUNCTION identity\.forget_erased_debate_dig_picks\(uuid\) TO debateai_erasure_runtime;$/mu);
  expect(declared.some(grant => !/^GRANT EXECUTE ON FUNCTION /u.test(grant))).toBe(false);
});

it("discloses exactly 0136's grants to the runtime role, the API's own role and the export worker (R22 W5-1)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0136_investigation_reports.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0136_investigation_reports.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Function grants only: no role holds a table right on the new table. Seven GRANT lines, every one disclosed: the
  // step adds no deletion function (an erased root's reports go by cascade from 0133's closings), so no erasure grant.
  expect(declared).toHaveLength(7);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(7);
  expect(sql).not.toMatch(/^GRANT [^\n]+ TO debateai_erasure_runtime;$/mu);
  expect(declared.some(grant => !/^GRANT EXECUTE ON FUNCTION /u.test(grant))).toBe(false);
});

it("discloses exactly 0142's grants, all to the runtime role (R22 team limit, decisions 14 and 24)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0142_team_limit.sql", "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(/^GRANT [^\n]+ TO debateai_runtime;$/gm)]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0142_team_limit.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Thirteen GRANT lines in all, every one of them a function grant to the runtime role: the step's tables and its
  // ownership move are not granted to anyone.
  expect(declared).toHaveLength(13);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(13);
});

it("discloses exactly 0171's grants, and records each grant it takes back under privilegeRevocations alone (the security review)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const source = "migrations/0171_security_review_hardening.sql";
  const sql = await readFile(source, "utf8");
  // One role per line, at the top level, so each line below is the whole statement: a function's EXECUTE, or (F5, the site's day) a ledger
  // table's INSERT or UPDATE.
  expect([...sql.matchAll(/^(?:GRANT|REVOKE) [^\n]+;$/gmu)].map(([statement]) => statement)
    .filter((statement) => !/^(?:GRANT [^\n]+ TO|REVOKE (?:EXECUTE ON FUNCTION \S+|(?:INSERT|UPDATE) ON ledger\.\w+) FROM) debateai_[a-z_]+;$/u.test(statement))).toEqual([]);
  const granted = [...sql.matchAll(/^GRANT ([^\n]+) TO (debateai_[a-z_]+);$/gmu)].map(([, grant, role]) => `${role!}:${grant!}`).sort();
  const disclosed = manifest.privilegeDisclosures.filter((entry) => entry.source === source)
    .flatMap(({ roleName, grants }) => grants.map((grant) => `${roleName}:${grant}`)).sort();
  expect(disclosed).toEqual(granted);
  const revoked = [...sql.matchAll(/^REVOKE (EXECUTE ON FUNCTION \S+|(?:INSERT|UPDATE) ON ledger\.\w+) FROM (debateai_[a-z_]+);$/gmu)]
    .map(([, revoke, role]) => `${role!}:${revoke!}`).sort();
  expect(revoked.length).toBeGreaterThan(0);
  const recorded = manifest.privilegeRevocations.filter((entry) => entry.source === source)
    .flatMap(({ roleName, revokes }) => revokes.map((revoke) => `${roleName}:${revoke}`)).sort();
  expect(recorded).toEqual(revoked);
  // Nowhere else: every revocation the manifest records is a line of its own step, and no step's disclosures name it as 0171's grant.
  for (const entry of manifest.privilegeRevocations) {
    const own = await readFile(entry.source, "utf8");
    for (const revoke of entry.revokes) expect(own, revoke).toContain(`REVOKE ${revoke} FROM ${entry.roleName};`);
  }
  for (const line of recorded) expect(disclosed, line).not.toContain(line);
});

it("discloses exactly 0172's one grant and records the one it takes back (M7: staff's door with the law replaces the release before's for the runtime)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const source = "migrations/0172_moderation_notice_fixes.sql";
  const sql = await readFile(source, "utf8");
  const granted = [...sql.matchAll(/^GRANT ([^\n]+) TO (debateai_[a-z_]+);$/gmu)].map(([, grant, role]) => `${role!}:${grant!}`).sort();
  const disclosed = manifest.privilegeDisclosures.filter((entry) => entry.source === source)
    .flatMap(({ roleName, grants }) => grants.map((grant) => `${roleName}:${grant}`)).sort();
  expect(disclosed).toEqual(granted);
  expect(granted).toEqual(["debateai_runtime:EXECUTE ON FUNCTION staff.public_review_act_grounded(jsonb,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,text)"]);
  const revoked = [...sql.matchAll(/^REVOKE (EXECUTE ON FUNCTION \S+) FROM (debateai_[a-z_]+);$/gmu)].map(([, revoke, role]) => `${role!}:${revoke!}`).sort();
  const recorded = manifest.privilegeRevocations.filter((entry) => entry.source === source)
    .flatMap(({ roleName, revokes }) => revokes.map((revoke) => `${roleName}:${revoke}`)).sort();
  expect(recorded).toEqual(revoked);
  expect(recorded).toEqual(["debateai_runtime:EXECUTE ON FUNCTION staff.public_review_act_grounded(jsonb,uuid,jsonb,jsonb,jsonb,jsonb,jsonb)"]);
});

it("discloses exactly 0208's grants: remember this device, to the API's authorization role and the export worker alone", async () => {
  const SOURCE = "migrations/0208_remembered_device.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0202: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Four functions of the authorization role (as 0200's sign-in steps) and the export worker's reader: no runtime, no billing
  // role, no marker, no table grant, and neither internal granted to anyone.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.complete_remembered_device_login(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.forget_remembered_devices(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_remembered_devices(uuid,uuid) TO debateai_data_export_worker;",
    "GRANT EXECUTE ON FUNCTION identity.read_remembered_devices(jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.remember_device(jsonb,jsonb) TO debateai_authorization_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(5);
});

it("discloses exactly 0209's grant: the Owner's door that re-opens a gate, to the API's billing role alone", async () => {
  const SOURCE = "migrations/0209_gate_reopen.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0208: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function of the API's billing role (as 0188's door), no table grant, and the body is granted to nobody.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION staff.record_gate_reopen(jsonb,uuid,jsonb,jsonb,jsonb) TO debateai_billing_runtime;"]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(1);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0231's grant: the session lookup without a write, to the API's authorization role alone", async () => {
  const SOURCE = "migrations/0231_session_check_without_a_write.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0209: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the authorization role's alone (as the lookup before it): no runtime, no billing role, no table grant.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION identity.authenticate_session_t9_v3(text,timestamptz,timestamptz) TO debateai_authorization_runtime;"]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(1);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0232's grant: the public list's read, to the cross-account marker alone", async () => {
  const SOURCE = "migrations/0232_public_listing.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0231: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // One function, the marker's alone (the API's system login, as 0194's count): no table grant, the triggers' functions no login's.
  expect(declared).toEqual(["GRANT EXECUTE ON FUNCTION serve.read_public_listing(integer,integer) TO debateai_rls_all_accounts;"]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(1);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0234's grants: the AI problems' read to the staff owner, the Owner's door to the API's billing role", async () => {
  const SOURCE = "migrations/0234_ai_problems.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0207: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions and no table grant: the step creates no table.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION ledger.read_ai_problems(integer) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_problems(jsonb,text,integer) TO debateai_billing_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0235's grants: the person's setting to the authorization login, the opening functions to the staff owner, the team's five doors to the API's billing role", async () => {
  const SOURCE = "migrations/0235_ai_work_reading.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0234: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Eleven functions and no table grant: no login reads or writes the step's three tables.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.ai_work_confirm_internal(uuid,uuid,boolean) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION identity.ai_work_open_internal(uuid,uuid,uuid,boolean) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION identity.ai_work_sealed_internal(uuid,uuid,uuid) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION identity.read_improve_setting(jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.turn_off_improve_setting(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.turn_on_improve_setting(jsonb,jsonb) TO debateai_authorization_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.change_ai_work_reader(jsonb,uuid,jsonb,jsonb,jsonb) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.confirm_ai_work(jsonb,text,uuid,boolean) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.open_ai_work(jsonb,text,uuid,uuid,jsonb,boolean) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_problems_v2(jsonb,text,integer,boolean) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_work_readers(jsonb,text) TO debateai_billing_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(11);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0236's grants: the read of one debate's calls to the staff owner, its door to the API's billing role", async () => {
  const SOURCE = "migrations/0236_debate_ai_calls.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0234: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions and no table grant: the step creates no table.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0237's grants: the press, the owner's reads, \"seen\" and the stop to the API's billing role, the sweep to the cross-account marker, the forget to the erasure login", async () => {
  const SOURCE = "migrations/0237_publish_waits.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0236: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Eleven functions and no table grant: no login reads or writes the wait's table; the five the others call are nobody's to call.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer,text) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION core.prepare_waiting_publication(uuid,uuid) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz,text) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.cancel_publish_wait(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.end_publish_wait(uuid,text,jsonb) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.forget_erased_debate_publish_wait(uuid) TO debateai_erasure_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.mark_publish_wait_seen(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_own_publish_wait(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_own_publish_waits(uuid,uuid[]) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_publish_waits_due(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.take_publish_wait_try(uuid,integer) TO debateai_rls_all_accounts;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(11);
  expect(sql).not.toMatch(/GRANT[^;]*(?:publish_wait_holds|publish_wait_open_internal|publish_wait_subject_internal|claim_publish_wait|mark_publish_wait_published)[^;]*TO debateai_/u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0238's grants: 0236's read and door under new names, the read to the staff owner, the door to the API's billing role", async () => {
  const SOURCE = "migrations/0238_cache_write_tokens.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0236: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions and no table grant: the two columns it adds are covered by the table's grants as they stand.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0240's grants: the next AI problems read and read of one debate's calls to the staff owner, their doors to the API's billing role", async () => {
  const SOURCE = "migrations/0240_backups_in_ai_reads.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0236: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Four functions and no table grant, as the earlier versions' grants were.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION ledger.read_ai_problems_v2(integer) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION ledger.read_debate_ai_calls_v3(uuid,bigint,boolean,boolean) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_problems_v3(jsonb,text,integer,boolean) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.read_debate_ai_calls_v3(jsonb,text,uuid,bigint,boolean,boolean) TO debateai_billing_runtime;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(4);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0241's grants: the export's two new readers to the export worker alone", async () => {
  const SOURCE = "migrations/0241_export_improve_setting_and_publish_waits.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0236: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions and no table grant: the worker reads neither table itself.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_improve_setting(uuid,uuid) TO debateai_data_export_worker;",
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_publish_waits(uuid,uuid) TO debateai_data_export_worker;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0242's grants: the runner's, the estimate's and the email's to the cross-account marker, the page and the doors to the API's billing role, the bodies to the staff owner, the forget to the erasure login", async () => {
  const SOURCE = "migrations/0242_late_work.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0237: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Twenty-seven functions and no table grant: no login reads or writes the late items' table; the triggers, the standing, the settled read
  // and the wait are nobody's.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(27);
  expect(sql).not.toMatch(/GRANT[^;]*(?:enforce_late_work_content|guard_late_work|late_work_standing_internal|late_work_settled_internal|late_work_wait_internal)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON identity\.late_work /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0243's grants: the writer and the waiting line's read to the cross-account marker, the person's read and the door to the API's billing role, the door's body to the staff owner, the forget to the erasure login", async () => {
  const SOURCE = "migrations/0243_run_expected_figure.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Eight functions and no table grant: no login reads or writes the figures' table; its update guard is nobody's, and a run's own
  // work is the samples' and the comparison's alone (they call it as its owner).
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(8);
  expect(sql).not.toMatch(/GRANT[^;]*reject_run_expected_figure_update[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT[^;]*run_own_work_micros[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON ledger\.run_expected_figure /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0245's grants: the member's two doors to the API's billing role, the audit row's two to the cross-account marker, root's take to no login", async () => {
  const SOURCE = "migrations/0245_team_tools_unlock.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  // As for 0242: every GRANT line naming one of the disclosed roles names it alone.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Four functions and no table grant: no login reads or writes the notes; the guard, the standing and root's take are nobody's.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(4);
  expect(sql).not.toMatch(/GRANT[^;]*(?:guard_tools_unlock_request|tools_unlock_standing_internal|take_tools_unlock_request)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON staff\.tools_unlock_request /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0247's grants: its schema and the four entry points to the erasure login, the two helpers to no login", async () => {
  const SOURCE = "migrations/0247_delete_takes_the_digs.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The schema's USAGE and four functions, no table; the two helpers are nobody's.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(5);
  expect(sql).not.toMatch(/GRANT[^;]*(?:private_erasure_dig_runs|private_erasure_lock_digs)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0248's grants: its schema and the one entry point to the erasure login", async () => {
  const SOURCE = "migrations/0248_dig_deleted_alone_rule.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The schema's USAGE and the one function, no table.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0249's grants: the public list's two reads by language, to the cross-account marker alone", async () => {
  const SOURCE = "migrations/0249_public_listing_languages.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Two functions, the marker's alone (the API's system login, as 0232's read): no table grant.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION serve.read_public_listing_in(text[],integer,integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION serve.read_public_listing_languages() TO debateai_rls_all_accounts;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0258's grants: the alarms' writer and retirement to the cross-account marker, the inner functions to the staff owner, the four doors to the billing role, the guard and the tables to no login", async () => {
  const SOURCE = "migrations/0258_failed_task_door_and_team_alarms.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Twelve functions, no table; no erasure, replay, export or request login; the guard and the 90 days are nobody's.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(12);
  expect(sql).not.toMatch(/GRANT[^;]*(?:guard_team_alarm|team_alarm_keep)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON (?:TABLE )?(?:identity\.failed_task_opening|core\.team_alarm|core\.team_alarm_day) /u);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_erasure_runtime|debateai_replay|debateai_data_export_worker|debateai_runtime|debateai_authorization_runtime);$/mu);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0257's grants: the doors and the tick to the billing role, the doors' bodies to the staff owner, the sweeps to the cross-account marker, the export reader to the worker", async () => {
  const SOURCE = "migrations/0257_failed_tasks_list_and_reopen.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Eighteen functions, no table; nothing to the erasure, replay or runner-only logins; 0254's reader, 0254's restated guard and the
  // rule for "is the stop ours" are granted to nobody.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(18);
  expect(sql).not.toMatch(/GRANT[^;]*(?:guard_team_reopen|guard_run_failure_mail|failed_run_blocked_internal|read_run_failures|reject_run_failure_change|run_stop_is_ours)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON (?:TABLE )?(?:core\.team_reopen|identity\.finished_mail_wish|core\.run_failure_mail) /u);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_erasure_runtime|debateai_replay|debateai_runtime|debateai_authorization_runtime);$/mu);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0254's grants: the runner's two writers and the sweep's wipe to the cross-account marker, the list and the guards to no login", async () => {
  const SOURCE = "migrations/0254_failure_says_what_and_where.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Five functions, the marker's alone; no table grant, no erasure grant (the debate's deletion takes a refused prompt by its cascade).
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(5);
  expect(sql).not.toMatch(/GRANT[^;]*(?:reject_run_failure_change|guard_refused_prompt|read_run_failures)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON (?:TABLE )?(?:core\.run_failure|identity\.refused_prompt) /u);
  expect(sql).not.toMatch(/TO debateai_erasure_runtime/u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0260's grants: the runner's six writers to the cross-account marker, the owner's reader to the billing role, the page's reader to the runtime role", async () => {
  const SOURCE = "migrations/0260_rewrite_and_answer_served_not_checked.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Eight functions, no table; no erasure grant; the restated rewrite shape keeps its grants (none).
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(8);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(sql).not.toMatch(/GRANT[^;]*path_rewrite_entry_json[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/TO debateai_erasure_runtime/u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0261's grants: the End door and the person's read to the billing role, the door's body to the staff owner, the two sweeps to the cross-account marker, the export's reader to the worker", async () => {
  const SOURCE = "migrations/0261_failed_run_end.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Six functions, no table; nothing to the erasure, replay or runner-only logins; the guard and the restated functions keep their own
  // grants, none new.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(6);
  expect(sql).not.toMatch(/GRANT[^;]*(?:guard_run_end|run_pre_start_kept|continue_failed_run|failed_run_facts_internal|failed_tasks_list_internal|reopen_failed_run_internal)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON (?:TABLE )?core\.run_end /u);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_erasure_runtime|debateai_replay|debateai_runtime|debateai_authorization_runtime);$/mu);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0259's grants: none, its two tables and their guard to no login (its writers and readers are 0260's)", async () => {
  const SOURCE = "migrations/0259_report_story_served_not_checked.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toEqual([]);
  expect(sql).not.toMatch(/^CREATE OR REPLACE FUNCTION (?!identity\.guard_report_story_not_checked\(\))/mu);
  expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SOURCE)).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0250's grants: its schema and the runner's and sweep's functions to the cross-account marker, the owner's three to the billing role, the helpers to no login", async () => {
  const SOURCE = "migrations/0250_one_check_with_a_proposed_version.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The schema's USAGE twice and ten functions, no table; no erasure, replay or export login; the helpers are nobody's.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(12);
  expect(sql).not.toMatch(/GRANT[^;]*(?:current_round|may_take_version|round_turn_id|open_round|open_waiting|own_edits_left|other_round_open|forget_owner|close_unwritten_round)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_erasure_runtime|debateai_replay|debateai_data_export_worker|debateai_runtime);$/mu);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0252's grants: its schema to the support login and the staff owner, the writers to the support login, the readers to the staff owner, the doors to the billing role, the export reader to the worker", async () => {
  const SOURCE = "migrations/0252_help_chat_conversations.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker|debateai_support";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The schema's USAGE twice and nineteen functions, no table; the export owner's USAGE and its one function are given by role name
  // inside a DO block, so the step works whatever that owner is called.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(21);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(sql).not.toMatch(/^GRANT [^;]* ON (?:support_chat|staff)\.[a-z_]+ TO /mu);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_erasure_runtime|debateai_replay|debateai_runtime|debateai_authorization_runtime|debateai_rls_all_accounts);$/mu);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0253's grants: the sweep's deletion and list that read a failed debate's hold, and a run's waived attempts, to the cross-account marker alone", async () => {
  const SOURCE = "migrations/0253_failed_debate_keeps_its_texts.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)].map(([statement]) => statement)
    .filter(statement => new RegExp(`\\bTO\\b.*\\b(?:${disclosed})\\b`, "u").test(statement)
      && !new RegExp(` TO (?:${disclosed});$`, "u").test(statement))).toEqual([]);
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Three functions, the marker's alone (as 0171 left the runner's readers): no table grant, nothing taken back.
  expect(declared).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.read_debates_holding_passages_after_hold(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.wipe_debate_passages_after_hold(uuid,text) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION ledger.call_waived_attempts_of_run(uuid) TO debateai_rls_all_accounts;"
  ]);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(3);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0255's grants: the new picks writer to the billing role, the runner's read of the fact to the cross-account marker, and nothing else", async () => {
  const SOURCE = "migrations/0255_nothing_typed_at_start.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(2);
  expect(sql).not.toMatch(/GRANT [^;]* ON (?:TABLE )?identity\.dig_pick_set/u);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_erasure_runtime|debateai_replay|debateai_data_export_worker|debateai_runtime|debateai_authorization_runtime);$/mu);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0256's grants: its schema and the API's five doors to the billing role, the runner's and the take-down's to the cross-account marker, the export's reader to the worker, the helpers to no login", async () => {
  const SOURCE = "migrations/0256_private_copy.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The schema's USAGE three times and twenty functions, no table; no erasure, replay or request-only login; the helpers are nobody's.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(23);
  expect(sql).not.toMatch(/GRANT[^;]*(?:guard_record|page_state|line_front|line_json|answers_json|digs_json|copy_running|mark_deleted)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_erasure_runtime|debateai_replay|debateai_runtime|debateai_authorization_runtime);$/mu);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0262's grants: the erasure schema and the copy's Delete to the erasure login, the API's five doors to the billing role, the runner's eight to the cross-account marker, the export's reader to the worker, the helpers and the tables to no login", async () => {
  const SOURCE = "migrations/0262_private_copy_way_out.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const disclosed = "debateai_runtime|debateai_staff_security_owner|debateai_billing_runtime|debateai_authorization_runtime|debateai_rls_all_accounts|debateai_erasure_runtime|debateai_data_export_worker";
  const actual = [...sql.matchAll(new RegExp(`^GRANT [^\\n]+ TO (?:${disclosed});$`, "gm"))]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // The erasure schema's USAGE and fifteen functions, no table; no replay or request-only login, the export worker its one reader; the
  // helpers are nobody's.
  expect([...sql.matchAll(/^GRANT [^\n]+;$/gm)]).toHaveLength(16);
  expect(sql).not.toMatch(/GRANT[^;]*(?:guard_reservation|end_reopenable|settle_reservation|readmitted_from)[^;]*TO debateai_/u);
  expect(sql).not.toMatch(/GRANT [^;]* ON TABLE /u);
  expect(sql).not.toMatch(/^GRANT [^;]*TO (?:debateai_replay|debateai_runtime|debateai_authorization_runtime);$/mu);
  expect([...sql.matchAll(/^GRANT [^;]*TO debateai_data_export_worker;$/gmu)].map(([line]) => line))
    .toEqual(["GRANT EXECUTE ON FUNCTION held_copy.read_data_export_way_out(uuid,uuid) TO debateai_data_export_worker;"]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("0263 grants nothing and takes nothing back: CREATE OR REPLACE keeps the public join's owner and grants", async () => {
  const SOURCE = "migrations/0263_public_join_refuses_a_private_dig.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  expect([...sql.matchAll(/^(?:GRANT|REVOKE) [^\n]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SOURCE)).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0264's grants: the list of a person's private copies and the public references of their copy's parent rows to the billing role, nothing to any other login", async () => {
  const SOURCE = "migrations/0264_private_copy_list.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION held_copy.list_own_copies(uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION held_copy.read_own_parent_refs(uuid,uuid) TO debateai_billing_runtime;"]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0265's grants and its one revoke: the API's four doors to the billing role, the runner's six to the cross-account marker, take_down taken from the runner", async () => {
  const SOURCE = "migrations/0265_private_copy_closed_pages.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toHaveLength(10);
  expect(actual.filter((grant) => grant.endsWith(" TO debateai_billing_runtime;"))).toEqual([
    "GRANT EXECUTE ON FUNCTION held_copy.confirm_material(uuid,uuid,uuid,integer) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION held_copy.read_own_copy_digs(uuid,uuid[]) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION held_copy.read_own_newest_material(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer) TO debateai_billing_runtime;"]);
  expect(actual.every((grant) => grant.endsWith(" TO debateai_billing_runtime;") || grant.endsWith(" TO debateai_rls_all_accounts;"))).toBe(true);
  const revoked = [...sql.matchAll(/^REVOKE (EXECUTE ON FUNCTION \S+) FROM (debateai_[a-z_]+);$/gmu)].map(([, revoke, role]) => `${role!}:${revoke!}`);
  expect(revoked).toEqual(["debateai_rls_all_accounts:EXECUTE ON FUNCTION held_copy.take_down(uuid)"]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE).flatMap(({ roleName, revokes }) => revokes.map((revoke) => `${roleName}:${revoke}`)))
    .toEqual(revoked);
});

it("discloses exactly 0266's grants and its one revoke: the API's two new doors to the billing role, 0256's five-argument record_material taken back from it", async () => {
  const SOURCE = "migrations/0266_private_copy_review_revision.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION held_copy.read_own_text_revision(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea,integer) TO debateai_billing_runtime;"]);
  const revoked = [...sql.matchAll(/^REVOKE (EXECUTE ON FUNCTION \S+) FROM (debateai_[a-z_]+);$/gmu)].map(([, revoke, role]) => `${role!}:${revoke!}`);
  expect(revoked).toEqual(["debateai_billing_runtime:EXECUTE ON FUNCTION held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)"]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE).flatMap(({ roleName, revokes }) => revokes.map((revoke) => `${roleName}:${revoke}`)))
    .toEqual(revoked);
});

it("discloses exactly 0267's grants: the support email's claim to the cross-account marker, the AI cost reads to the staff owner, the Owner's doors to the billing role, no revoke", async () => {
  const SOURCE = "migrations/0267_setup_fault_mail_and_site_paid.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION core.claim_run_failure_mails_v2(integer,text[],text[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.setup_mail_held_internal() TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_debate_v2(uuid) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION ledger.read_ai_cost_span_v2(integer,integer) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_cost_debate_v2(jsonb,text,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.read_ai_cost_v2(jsonb,text,integer,integer) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION staff.read_setup_mail_held(jsonb,text,boolean) TO debateai_billing_runtime;"]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0268's grants: the runner's writer and the retire sweep to the cross-account marker, the list to the staff owner, the team's door to the billing role, nothing else", async () => {
  const SOURCE = "migrations/0268_skipped_turn_rows.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION core.record_run_turn_skip(uuid,uuid,text,text,text,text,text,text) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.retire_run_turn_skips(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.skipped_turns_list_internal(integer) TO debateai_staff_security_owner;",
    "GRANT EXECUTE ON FUNCTION staff.read_skipped_turns(jsonb,text,integer,boolean) TO debateai_billing_runtime;"]);
  expect(sql).not.toMatch(/GRANT [^;]* ON (?:TABLE )?core\.run_turn_skip /u);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0269's grants and takes none back: the runner's sweep and the API's three notice doors to the cross-account marker, the site's deletion to the erasure login", async () => {
  const SOURCE = "migrations/0269_private_copy_after_a_review.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION erasure_held_copy.prepare_closed_copy_erasures(integer,timestamptz,uuid) TO debateai_erasure_runtime;",
    "GRANT EXECUTE ON FUNCTION held_copy.claim_notices(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION held_copy.complete_notice(uuid,uuid,text) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION held_copy.read_notice(uuid,uuid) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION held_copy.settle_copy_pages(integer) TO debateai_rls_all_accounts;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0270's grants and takes none back: the room's ready-minutes read to the cross-account marker alone", async () => {
  const SOURCE = "migrations/0270_run_ready_minutes.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION ledger.read_expected_ready_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[]) TO debateai_rls_all_accounts;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0272's grant and takes none back: the private copy's dig check to the billing role, nothing to any other login", async () => {
  const SOURCE = "migrations/0272_private_copy_dig_check.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION held_copy.check_dig(uuid,uuid,uuid,uuid,text) TO debateai_billing_runtime;"]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("0273 grants nothing and takes nothing back: CREATE OR REPLACE keeps the gate re-open door's owner and grants", async () => {
  const SOURCE = "migrations/0273_gate_reopen_openai.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  expect([...sql.matchAll(/^(?:GRANT|REVOKE|ALTER) [^\n]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SOURCE)).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0274's grants and takes none back: the person's own ready-kind read to the API's request login alone", async () => {
  const SOURCE = "migrations/0274_run_ready_by.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION ledger.read_own_run_ready_kind(uuid,uuid) TO debateai_billing_runtime;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("0275 grants nothing and closes only its own new function to PUBLIC: a trigger function needs no grant", async () => {
  const SOURCE = "migrations/0275_same_company_review.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  expect([...sql.matchAll(/^(?:GRANT|REVOKE|ALTER) [^\n]+;$/gmu)].map(([statement]) => statement))
    .toEqual(["REVOKE ALL ON FUNCTION ledger.reject_same_maker_node_review_v2() FROM PUBLIC;"]);
  expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SOURCE)).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0276's grants and takes none back: the marks to the cross-account marker alone, the sign-ins' read to the authorization login alone", async () => {
  const SOURCE = "migrations/0276_live_marks.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.read_live_debate_marks(uuid[],uuid[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_live_own_marks(uuid[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_live_public_marks(uuid[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_live_sessions(text[]) TO debateai_authorization_runtime;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0277's grants and takes none back: the writer to the system login alone, no grant on an earlier object, none for the team's total", async () => {
  const SOURCE = "migrations/0277_before_start_link.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toHaveLength(10);
  const created = [...sql.matchAll(/^CREATE (?:TABLE IF NOT EXISTS|OR REPLACE FUNCTION) ([a-z_.0-9]+)/gmu)].map((match) => match[1]!);
  for (const statement of actual) expect(created, statement).toContain(/ ON (?:FUNCTION )?([a-z_.0-9]+)/u.exec(statement)![1]);
  expect(actual.filter((statement) => statement.endsWith(" TO debateai_rls_all_accounts;")).map((statement) => statement.slice(0, statement.indexOf("("))))
    .toEqual(["GRANT EXECUTE ON FUNCTION identity.record_ask_clarify_try_charge"]);
  expect(actual.join("\n")).not.toContain("read_team_before_start_given_back");
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0279's grants and takes none back: a waiting run's start and a waiting dig's place to the API's login alone, the hop to nobody", async () => {
  const SOURCE = "migrations/0279_waiting_run_handover.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.read_waiting_dig(uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.start_waiting_run_in_release(uuid,timestamptz,text,bigint) TO debateai_billing_runtime;"
  ]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0280's grants and takes none back: the parts' writer and reader and the two reads that open nothing, to the runtime alone", async () => {
  const SOURCE = "migrations/0280_path_result.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION core.read_end_game_turn(uuid) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION core.read_path_result_parts(uuid,text) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION core.record_path_result_part(uuid,text,jsonb,bytea) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION core.run_has_end_game(uuid) TO debateai_runtime;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0281's grants and takes none back: the public page's result's writer and reader to the API's runtime, an update's writer and the purge to the marker", async () => {
  const SOURCE = "migrations/0281_public_debate_result.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION identity.purge_public_debate_results(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_public_debate_result(uuid) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.record_public_debate_result(uuid,uuid,jsonb,jsonb) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.record_public_debate_result_update(uuid,uuid,jsonb) TO debateai_rls_all_accounts;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0282's grants and takes none back: the counts' writer to the cross-account marker, the read's body to the staff owner, the door to the billing role, no table to any login", async () => {
  const SOURCE = "migrations/0282_right_now_counts.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  // Seven functions, the read's body to two; every grant is one line and none is on a table.
  expect(actual).toHaveLength(8);
  expect([...sql.matchAll(/^\s*GRANT\b/gmu)]).toHaveLength(8);
  expect(actual.every((statement) => statement.startsWith("GRANT EXECUTE ON FUNCTION "))).toBe(true);
  // What it closes is its own new objects, never a grant an earlier step made.
  for (const [, objects] of sql.matchAll(/^REVOKE ALL ON (?:FUNCTION )?([\s\S]*?)\n {2}FROM /gmu)) {
    expect([...objects!.matchAll(/\b(?:core|staff|ledger|identity|billing)\.(\w+)/gu)].filter(([, name]) => !name!.includes("right_now"))).toEqual([]);
  }
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0292's grants and takes none back: the finish's writer to the system login alone, none on an earlier object", async () => {
  const SOURCE = "migrations/0292_set_aside_finish.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toHaveLength(11);
  const created = [...sql.matchAll(/^CREATE (?:TABLE IF NOT EXISTS|OR REPLACE FUNCTION) ([a-z_.0-9]+)/gmu)].map((match) => match[1]!);
  for (const statement of actual) expect(created, statement).toContain(/ ON (?:FUNCTION )?([a-z_.0-9]+)/u.exec(statement)![1]);
  expect(actual.filter((statement) => statement.endsWith(" TO debateai_rls_all_accounts;")))
    .toEqual(["GRANT EXECUTE ON FUNCTION ledger.record_set_aside_finish(uuid) TO debateai_rls_all_accounts;"]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0302's grant and takes none back: the state of an open point of a public page, to the API's billing role alone", async () => {
  const SOURCE = "migrations/0302_public_open_point_dig.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim());
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`));
  expect(actual).toEqual(declared);
  // One function, the billing role's alone, as 0202's: no runtime, no marker, no export worker, no erasure login, no table grant.
  expect(actual).toEqual(["GRANT EXECUTE ON FUNCTION identity.read_public_point_state(uuid,text) TO debateai_billing_runtime;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0303's grants and takes none back: an open point's hold, join and release to the billing role, the points' read to the page's login", async () => {
  const SOURCE = "migrations/0303_public_open_point_hold.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement);
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`));
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.hold_public_point(uuid,uuid,uuid,text) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.join_public_point(uuid,uuid,uuid,uuid,text) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.release_public_point(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_public_points(uuid) TO debateai_runtime;"
  ]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0293's grants and takes none back: a person's Cancel and their kept questions to the API's login, every account's to the marker alone", async () => {
  const SOURCE = "migrations/0293_waiting_run_cancel.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.cancel_waiting_run(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.hold_waiting_question(uuid,uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_started_questions(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_waiting_questions(uuid) TO debateai_billing_runtime;"
  ]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0297's grants and takes none back: the cards' hold, join and release to the billing role, their read to the page's login, their mark and their count to the marker, the export's read to its worker", async () => {
  const SOURCE = "migrations/0297_linked_public_cards.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.count_public_dig_cards(uuid) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.hold_public_cards(uuid,uuid,uuid,text[]) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.join_public_cards(uuid,uuid,uuid,uuid,text[]) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_data_export_linked_cards(uuid,uuid) TO debateai_data_export_worker;",
    "GRANT EXECUTE ON FUNCTION identity.read_live_card_marks(uuid[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.read_public_cards(uuid) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.release_public_cards(uuid,uuid) TO debateai_billing_runtime;"]);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0298's grants and takes none back: the alarms' four functions to the cross-account marker alone, no table to any login", async () => {
  const SOURCE = "migrations/0298_waiting_alarms.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toHaveLength(4);
  expect([...sql.matchAll(/^\s*GRANT\b/gmu)]).toHaveLength(4);
  expect(actual.every((statement) => /^GRANT EXECUTE ON FUNCTION .+ TO debateai_rls_all_accounts;$/u.test(statement))).toBe(true);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0296's grants and takes none back: the press and the owner's reads to the request login, the sweep's to the system login, one each to the erasure and the export", async () => {
  const SOURCE = "migrations/0296_publish_requests.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const disclosed = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE);
  expect(actual).toEqual(disclosed.flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort());
  expect(disclosed.map(({ roleName, grants }) => [roleName, grants.length])).toEqual([
    ["debateai_billing_runtime", 5], ["debateai_rls_all_accounts", 11], ["debateai_erasure_runtime", 2], ["debateai_data_export_worker", 1]]);
  expect(actual.some((statement) => /_internal\(|stop_reason|stage_shown|publish_request_review/u.test(statement))).toBe(false);
  expect([...sql.matchAll(/^REVOKE EXECUTE ON FUNCTION \S+ FROM debateai_[a-z_]+;$/gmu)]).toEqual([]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0295's grants and takes none back: no login gets a table, and the press and its passes are the erasure login's alone", async () => {
  const SOURCE = "migrations/0295_debate_deletion_request.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION debate_deletion.advance(uuid) TO debateai_erasure_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.ask_question(uuid,uuid,integer) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.due(integer) TO debateai_erasure_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.is_leaving(uuid) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.keep_question(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.leaving_of(uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.leaving_questions(uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.live_debate_marks(uuid[],uuid[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.live_list_marks(uuid[]) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.overdue(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.press(uuid,uuid,uuid,uuid,text,integer) TO debateai_erasure_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.publish_may_go_on(uuid) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.read_data_export(uuid,uuid) TO debateai_data_export_worker;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.read_own(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.retire(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION debate_deletion.take_questions(integer) TO debateai_rls_all_accounts;",
    "GRANT USAGE ON SCHEMA debate_deletion TO debateai_billing_runtime;",
    "GRANT USAGE ON SCHEMA debate_deletion TO debateai_data_export_worker;",
    "GRANT USAGE ON SCHEMA debate_deletion TO debateai_erasure_runtime;",
    "GRANT USAGE ON SCHEMA debate_deletion TO debateai_rls_all_accounts;",
    "GRANT USAGE ON SCHEMA debate_deletion TO debateai_runtime;"].sort());
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0294's grants and takes none back: the writer, the count and the way back in line to the system login alone, the reads and the start to the API's, how long an AI has been away to the runtime role, the tables to nobody", async () => {
  const SOURCE = "migrations/0294_waiting_for_ais.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(actual).toEqual(declared);
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION core.count_ais_wait(timestamptz) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.provider_absent_since(text) TO debateai_runtime;",
    "GRANT EXECUTE ON FUNCTION core.record_run_ais_wait(uuid,text,timestamptz) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.return_run_to_line(uuid,uuid,text,timestamptz) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.run_is_back_in_line(uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION core.run_waits_for_ais(uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION core.runs_restarted_since(timestamptz) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION core.start_returned_run(uuid,timestamptz,text,bigint) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.hold_run_question(uuid,uuid,uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_away_questions(uuid) TO debateai_billing_runtime;",
    "GRANT EXECUTE ON FUNCTION identity.read_served_questions(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.take_back_waiting_run(uuid,uuid) TO debateai_billing_runtime;",
    "GRANT SELECT ON core.run_in_line_v TO debateai_billing_runtime;"
  ]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0300's grants and takes none back: the tick to the API's login, the sweep's two to the system login alone", async () => {
  const SOURCE = "migrations/0300_waiting_mail.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const actual = [...(await readFile(SOURCE, "utf8")).matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement).sort();
  expect(actual).toEqual(manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE)
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort());
  expect(actual).toEqual([
    "GRANT EXECUTE ON FUNCTION identity.claim_unstarted_mails(integer) TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.follow_waiting_mails() TO debateai_rls_all_accounts;",
    "GRANT EXECUTE ON FUNCTION identity.wish_waiting_mail(uuid,uuid,text,boolean) TO debateai_billing_runtime;"
  ]);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses exactly 0301's grants and takes none back: the site's work to the system login, the owner's two to the request login, one each to a public page, the erasure and the export", async () => {
  const SOURCE = "migrations/0301_cleaned_versions.sql";
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile(SOURCE, "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+;$/gmu)].map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const disclosed = manifest.privilegeDisclosures.filter(entry => entry.source === SOURCE);
  expect(actual).toEqual(disclosed.flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort());
  // One of each is the schema's USAGE.
  expect(disclosed.map(({ roleName, grants }) => [roleName, grants.length])).toEqual([["debateai_rls_all_accounts", 18],
    ["debateai_billing_runtime", 4], ["debateai_runtime", 2], ["debateai_erasure_runtime", 2], ["debateai_data_export_worker", 2]]);
  expect(actual.some((statement) => /stand_of|drop_texts|hold_proposal|lock_debate|guard_|enforce_content|refused_codes/u.test(statement))).toBe(false);
  expect(manifest.privilegeRevocations.filter((entry) => entry.source === SOURCE)).toEqual([]);
});

it("discloses no 0174 grant and records the one it takes back (0150's staff review door without a ground is no longer the runtime's)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const source = "migrations/0174_public_review_ungrounded_door.sql";
  const sql = await readFile(source, "utf8");
  // One statement outside the contract block, and no grant at all: the step only takes back.
  expect([...sql.matchAll(/^(?:GRANT|REVOKE) [^\n]+;$/gmu)].map(([statement]) => statement))
    .toEqual(["REVOKE EXECUTE ON FUNCTION staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb) FROM debateai_runtime;"]);
  expect(manifest.privilegeDisclosures.filter((entry) => entry.source === source)).toEqual([]);
  const revoked = [...sql.matchAll(/^REVOKE (EXECUTE ON FUNCTION \S+) FROM (debateai_[a-z_]+);$/gmu)].map(([, revoke, role]) => `${role!}:${revoke!}`).sort();
  const recorded = manifest.privilegeRevocations.filter((entry) => entry.source === source)
    .flatMap(({ roleName, revokes }) => revokes.map((revoke) => `${roleName}:${revoke}`)).sort();
  expect(recorded).toEqual(revoked);
  expect(recorded).toEqual(["debateai_runtime:EXECUTE ON FUNCTION staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb)"]);
  // 0150's disclosure of the grant stays as history: the step it came from still makes it, and 0174 takes it back after.
  expect(manifest.privilegeDisclosures.filter((entry) => entry.source === "migrations/0150_public_review.sql")
    .flatMap(({ roleName, grants }) => grants.map((grant) => `${roleName}:${grant}`)))
    .toContain("debateai_runtime:EXECUTE ON FUNCTION staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb)");
});


it("discloses every 0127 publication review grant, including the run ownership columns", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0127_publication_review.sql", "utf8");
  const actual = [...sql.matchAll(/^GRANT [^\n]+ TO (?:debateai_runtime|debateai_staff_security_owner|debateai_staff_recovery);$/gm)]
    .map(([statement]) => statement.replace(/\s+/gu, " ").trim()).sort();
  const declared = manifest.privilegeDisclosures.filter(entry => entry.source === "migrations/0127_publication_review.sql")
    .flatMap(({ roleName, grants }) => grants.map(grant => `GRANT ${grant} TO ${roleName};`)).sort();
  expect(declared).toEqual(actual);
  expect(declared).toContain("GRANT SELECT (run_id, asker_id) ON core.run TO debateai_staff_security_owner;");
});

it("lists every new 0127 staff-owned review object in the production ownership manifest", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const sql = await readFile("migrations/0127_publication_review.sql", "utf8");
  const role = manifest.ownershipRoles.find(({ roleName }) => roleName === "debateai_staff_security_owner");
  expect(role).toBeDefined();

  const relations = [...sql.matchAll(/^ALTER TABLE (staff\.publication_review_\w+) OWNER TO debateai_staff_security_owner;$/gmu)]
    .map((match) => match[1]!);
  const functions = [...sql.matchAll(/^ALTER FUNCTION (staff\.\w*publication_review\w*)\([^\n]*\) OWNER TO debateai_staff_security_owner;$/gmu)]
    .map((match) => match[1]!);
  expect(relations).toEqual(["staff.publication_review_event"]);
  expect(functions.sort()).toEqual([
    "staff.decide_publication_review", "staff.list_publication_reviews",
    "staff.open_publication_review", "staff.record_publication_review_copy"
  ]);
  for (const name of relations) expect(role!.ownsRelations).toContain(name);
  for (const name of functions) expect(role!.ownsFunctions).toContain(name);
});

it("S2.8-a the release note names every principal id, login, role and environment key the manifest adds (CONTAINS each)", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  const note = await readFile("docs/releases/2026-10-23-row-level-security.md", "utf8");
  // Row-level security (S01, D29, D47, D48): two API logins outside a request and the cross-account marker role.
  const added = manifest.principals.filter(({ id }) => id === "api-system" || id === "api-authorization-system");
  expect(added.map(({ id, roleName }) => [id, roleName])).toEqual([
    ["api-system", "debateai_prod_api_system"],
    ["api-authorization-system", "debateai_prod_api_authorization_system"]
  ]);
  expect(manifest.capabilityRoles.map(({ roleName }) => roleName)).toContain("debateai_rls_all_accounts");
  const keys = [...new Set(added.flatMap(({ connectionPurposes }) => connectionPurposes.map(({ environmentKey }) => environmentKey)))]
    .filter((key): key is string => key !== null && key !== "DATABASE_URL").sort();
  expect(keys).toEqual(["API_AUTHORIZATION_SYSTEM_DATABASE_URL", "API_SYSTEM_DATABASE_URL"]);
  // RUNNER_DATABASE_URL is development only (S2.4) and never in the production manifest.
  for (const name of [...added.flatMap(({ id, roleName }) => [id, roleName]), "debateai_rls_all_accounts", ...keys, "RUNNER_DATABASE_URL"]) {
    expect(note, name).toContain(name);
  }
});
