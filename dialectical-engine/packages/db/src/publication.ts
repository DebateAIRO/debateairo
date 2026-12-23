import type { Pool, PoolClient } from "pg";
import {
  type AuditContextHasher,
  type CryptoEnvelope
} from "@debateai/crypto";
import type { AuthSourceContext } from "./identity.js";
import type { RefusalRecord } from "./public-debates.js";
import { crossAccount, crossAccountPool } from "./account-context.js";
import { publishUnlessLeaving } from "./debate-deletion.js";
import { withPublicationContentLease, type PublicationLeaseMode } from "./publication-lease.js";
import { FLOOR_BASIS_INCOMPLETE_SQL } from "./serve-disclosure.js";

const PUBLICATION_TRANSITION_SIGNATURE =
  "core.transition_run_publication(uuid,uuid,uuid,uuid,uuid,text,text,uuid,text,jsonb,timestamptz,uuid,uuid,uuid)";
const STEP_UP_ROTATION_SIGNATURE =
  "identity.rotate_session_after_step_up_with_audit(uuid,uuid,text,uuid,bigint,uuid,text,text,text,jsonb,timestamptz,uuid,text,text,uuid,timestamptz,jsonb)";

type PublicationDatabaseRoleWitness = Readonly<{
  sessionPrincipal: string;
  principal: string;
  sessionPrincipalIsSuperuser: boolean;
  principalIsSuperuser: boolean;
  canTransition: boolean;
  canRotateAfterStepUp: boolean;
  isAuthorizationMember: boolean;
  canSelectGrant: boolean;
  canInsertGrant: boolean;
  canUpdateGrant: boolean;
  canDeleteGrant: boolean;
}>;

async function readPublicationDatabaseRoleWitness(pool: Pool): Promise<PublicationDatabaseRoleWitness> {
  const result = await pool.query<{
    session_principal: string;
    principal: string;
    session_principal_is_superuser: boolean;
    principal_is_superuser: boolean;
    can_transition: boolean;
    can_rotate_after_step_up: boolean;
    is_authorization_member: boolean;
    can_select_grant: boolean;
    can_insert_grant: boolean;
    can_update_grant: boolean;
    can_delete_grant: boolean;
  }>(`
    SELECT session_user AS session_principal,
      current_user AS principal,
      COALESCE((
        SELECT role.rolsuper FROM pg_catalog.pg_roles AS role
        WHERE role.rolname=session_user
      ),true) AS session_principal_is_superuser,
      COALESCE((
        SELECT role.rolsuper FROM pg_catalog.pg_roles AS role
        WHERE role.rolname=current_user
      ),true) AS principal_is_superuser,
      has_function_privilege(current_user,$1,'EXECUTE') AS can_transition,
      has_function_privilege(current_user,$2,'EXECUTE') AS can_rotate_after_step_up,
      pg_has_role(current_user,'debateai_authorization_runtime','MEMBER')
        AS is_authorization_member,
      has_table_privilege(current_user,'identity.step_up_grant','SELECT') AS can_select_grant,
      has_table_privilege(current_user,'identity.step_up_grant','INSERT') AS can_insert_grant,
      has_table_privilege(current_user,'identity.step_up_grant','UPDATE') AS can_update_grant,
      has_table_privilege(current_user,'identity.step_up_grant','DELETE') AS can_delete_grant
  `, [PUBLICATION_TRANSITION_SIGNATURE, STEP_UP_ROTATION_SIGNATURE]);
  const row = result.rows[0];
  if (row === undefined) throw new TypeError("PUBLICATION_DATABASE_ROLE_ATTESTATION_FAILED");
  return Object.freeze({
    sessionPrincipal: row.session_principal,
    principal: row.principal,
    sessionPrincipalIsSuperuser: row.session_principal_is_superuser,
    principalIsSuperuser: row.principal_is_superuser,
    canTransition: row.can_transition,
    canRotateAfterStepUp: row.can_rotate_after_step_up,
    isAuthorizationMember: row.is_authorization_member,
    canSelectGrant: row.can_select_grant,
    canInsertGrant: row.can_insert_grant,
    canUpdateGrant: row.can_update_grant,
    canDeleteGrant: row.can_delete_grant
  });
}

export async function assertPublicationDatabaseRoleSeparation(
  publicationPool: Pool,
  authorizationPool: Pool
): Promise<void> {
  // This is a startup capability attestation, not a URL-string comparison.
  // It therefore also rejects aliases, equivalent connection strings, a
  // superuser, or any dual-role login before the API begins serving traffic.
  const [publication, authorization] = await Promise.all([
    readPublicationDatabaseRoleWitness(publicationPool),
    readPublicationDatabaseRoleWitness(authorizationPool)
  ]);
  const publicationCanTouchGrant = publication.canSelectGrant
    || publication.canInsertGrant
    || publication.canUpdateGrant
    || publication.canDeleteGrant;
  const authorizationCanTouchGrant = authorization.canSelectGrant
    || authorization.canInsertGrant
    || authorization.canUpdateGrant
    || authorization.canDeleteGrant;
  if (publication.sessionPrincipal !== publication.principal
    || authorization.sessionPrincipal !== authorization.principal
    || publication.sessionPrincipalIsSuperuser
    || publication.principalIsSuperuser
    || authorization.sessionPrincipalIsSuperuser
    || authorization.principalIsSuperuser
    || publication.principal === authorization.principal
    || !publication.canTransition
    || publication.canRotateAfterStepUp
    || publication.isAuthorizationMember
    || publicationCanTouchGrant
    || !authorization.canRotateAfterStepUp
    || !authorization.isAuthorizationMember
    || authorizationCanTouchGrant) {
    throw new TypeError("PUBLICATION_DATABASE_ROLES_MUST_BE_SEPARATE");
  }
}

export async function assertPublicationCleanupDatabaseRole(pool: Pool): Promise<void> {
  const result = await pool.query<{
    session_principal: string;
    principal: string;
    rolsuper: boolean;
    rolcreaterole: boolean;
    rolcreatedb: boolean;
    rolreplication: boolean;
    rolbypassrls: boolean;
    cleanup_member: boolean;
    runtime_member: boolean;
    authorization_member: boolean;
    claim_cleanup: boolean;
    complete_cleanup: boolean;
    claim_provision: boolean;
    complete_provision: boolean;
    can_transition: boolean;
    cleanup_table_dml: boolean;
  }>(`
    SELECT session_user AS session_principal,current_user AS principal,
      role.rolsuper,role.rolcreaterole,role.rolcreatedb,role.rolreplication,
      role.rolbypassrls,
      pg_has_role(current_user,'debateai_publication_cleanup','USAGE') AS cleanup_member,
      pg_has_role(current_user,'debateai_runtime','MEMBER') AS runtime_member,
      pg_has_role(current_user,'debateai_authorization_runtime','MEMBER') AS authorization_member,
      has_function_privilege(current_user,
        'serve.claim_publication_key_cleanup(integer)','EXECUTE') AS claim_cleanup,
      has_function_privilege(current_user,
        'serve.complete_publication_key_cleanup(uuid,uuid,text)','EXECUTE') AS complete_cleanup,
      has_function_privilege(current_user,
        'serve.claim_publication_key_provision_cleanup(integer)','EXECUTE') AS claim_provision,
      has_function_privilege(current_user,
        'serve.complete_publication_key_provision_cleanup(uuid,uuid)','EXECUTE') AS complete_provision,
      COALESCE((
        SELECT has_function_privilege(current_user,procedure.oid,'EXECUTE')
        FROM pg_catalog.pg_proc AS procedure
        JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid=procedure.pronamespace
        WHERE namespace.nspname='core' AND procedure.proname='transition_run_publication'
          AND pg_catalog.pg_get_function_identity_arguments(procedure.oid)=
            'uuid, uuid, uuid, uuid, uuid, text, text, uuid, text, jsonb, timestamp with time zone, uuid, uuid, uuid'
      ),false) AS can_transition,
      has_table_privilege(current_user,'serve.publication_key_cleanup_intent','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        AS cleanup_table_dml
    FROM pg_catalog.pg_roles AS role WHERE role.rolname=current_user
  `);
  const row = result.rows[0];
  if (row === undefined
    || row.session_principal !== row.principal
    || row.rolsuper || row.rolcreaterole || row.rolcreatedb
    || row.rolreplication || row.rolbypassrls
    || !row.cleanup_member || row.runtime_member || row.authorization_member
    || !row.claim_cleanup || !row.complete_cleanup
    || !row.claim_provision || !row.complete_provision
    || row.can_transition || row.cleanup_table_dml) {
    throw new TypeError("PUBLICATION_CLEANUP_DATABASE_ROLE_INVALID");
  }
}

type PreparedAuditContext = Readonly<{
  schema: "s10-publication-event-v2";
}>;

export type PublicationTransitionInput = Readonly<{
  runId: string;
  userId: string;
  ownerRef: string;
  sessionId: string;
  grantTokenHash: string;
  occurredAt: Date;
  source: AuthSourceContext;
}>;

export type PublicationPreflightDenialInput = Readonly<{
  userId: string;
  sessionId: string;
  occurredAt: Date;
  requestId: string | undefined;
}>;

export type PublishTransitionInput = PublicationTransitionInput & Readonly<{
  publicationRef: string;
  expectedPseudonym: string;
  contentCiphertext: CryptoEnvelope;
}>;

export type PublicSnapshotRecord = Readonly<{
  publicationRef: string;
  runId: string;
  contentCiphertext: CryptoEnvelope;
  createdAt: Date;
  /**
   * The first author's pseudonym, read from their account at this read; null once the account is gone. The stored copy
   * never holds it, so erasing the account is what removes the name: nothing is left to rewrite.
   */
  authorPseudonym: string | null;
}>;

export type PublicationKeyProvisionCleanup = Readonly<{
  publicationRef: string;
  runId: string;
  userId: string;
  ownerRef: string;
  claimToken: string;
}>;

export type PublicationKeyCleanupClaim = Readonly<{
  publicationRef: string;
  claimToken: string;
}>;

type PublicationAction = "PUBLISH" | "UNPUBLISH";

type PublicationEventRefs = Readonly<{
  reservationId: string;
  visibilityEventId: string | null;
  visibilityActorRef: string | null;
  auditId: string;
  auditActorRef: string;
  auditTargetRef: string;
  deniedAuditId: string | null;
  deniedAuditActorRef: string | null;
  deniedAuditTargetRef: string | null;
}>;

export class PostgresPublicationRepository {
  constructor(
    private readonly pool: Pool,
    private readonly auditContext: AuditContextHasher
  ) {}

  /**
   * NV-21: `use` gets the lease's own connection, so a body that reads on it holds one pooled connection, not two.
   * Row-level security S01 (X10): a shared lease is a public reader's, whose reads on that connection (readPublic,
   * revalidatePublic) see other accounts' publications, so it is taken on the pool's cross-account target (api-system); a
   * request's own login would see only its own rows there. A pool with no target (the runner, the evaluator, tests) is
   * its own target. Exclusive leases (key cleanup, erasure, publish) stay on this pool.
   */
  withContentLease<T>(
    publicationRef: string,
    use: (client: PoolClient) => Promise<T>,
    mode: PublicationLeaseMode = "exclusive"
  ): Promise<T> {
    const leasePool = mode === "shared" ? crossAccountPool(this.pool, "X10") : this.pool;
    return withPublicationContentLease(leasePool,[publicationRef],async (lease) => use(lease.client),mode);
  }

  private async prepareAuditContext(source: AuthSourceContext): Promise<PreparedAuditContext> {
    // Network/request correlation belongs only to the mutable attribution
    // binding. Immutable publication audit is deliberately event-local so a
    // public snapshot cannot expand into the actor's other audit history.
    void source;
    void this.auditContext;
    return Object.freeze({ schema: "s10-publication-event-v2" as const });
  }

  private async reserveEventRefs(input: Readonly<{
    userId: string;
    sessionId: string;
    runId: string | null;
    action: PublicationAction | "PREFLIGHT_DENIAL";
    grantTokenHash: string | null;
  }>): Promise<PublicationEventRefs | null> {
    const result = await this.pool.query<{
      reservation_id: string;
      visibility_event_id: string | null;
      visibility_actor_ref: string | null;
      audit_id: string;
      audit_actor_ref: string;
      audit_target_ref: string;
      denied_audit_id: string | null;
      denied_audit_actor_ref: string | null;
      denied_audit_target_ref: string | null;
    }>(`
      SELECT * FROM identity.reserve_publication_event_refs($1,$2,$3,$4,$5)
    `, [input.userId, input.sessionId, input.runId, input.action, input.grantTokenHash]);
    const row = result.rows[0];
    return row === undefined ? null : Object.freeze({
      reservationId: row.reservation_id,
      visibilityEventId: row.visibility_event_id,
      visibilityActorRef: row.visibility_actor_ref,
      auditId: row.audit_id,
      auditActorRef: row.audit_actor_ref,
      auditTargetRef: row.audit_target_ref,
      deniedAuditId: row.denied_audit_id,
      deniedAuditActorRef: row.denied_audit_actor_ref,
      deniedAuditTargetRef: row.denied_audit_target_ref
    });
  }

  async preflightGrant(
    input: Pick<PublicationTransitionInput,
      "runId" | "userId" | "sessionId" | "grantTokenHash">,
    action: PublicationAction
  ): Promise<boolean> {
    const result = await this.pool.query<{ live: boolean }>(
      "SELECT identity.publication_grant_is_live($1,$2,$3,$4,$5) AS live",
      [input.grantTokenHash, input.sessionId, input.userId, action, input.runId]
    );
    return result.rows[0]?.live === true;
  }

  async prepareKeyProvision(input: Readonly<{
    publicationRef: string;
    runId: string;
    userId: string;
    ownerRef: string;
    sessionId: string;
    grantTokenHash: string;
  }>): Promise<boolean> {
    const result = await this.pool.query<{ prepared: boolean }>(`
      SELECT serve.prepare_publication_key_provision($1,$2,$3,$4,$5,$6) AS prepared
    `, [
      input.publicationRef,input.runId,input.userId,input.ownerRef,
      input.sessionId,input.grantTokenHash
    ]);
    return result.rows[0]?.prepared === true;
  }

  async abandonKeyProvision(publicationRef: string,userId: string): Promise<boolean> {
    const result = await this.pool.query<{ abandoned: boolean }>(`
      SELECT serve.abandon_publication_key_provision($1,$2) AS abandoned
    `, [publicationRef,userId]);
    return result.rows[0]?.abandoned === true;
  }

  async claimKeyProvisionCleanup(limit = 100): Promise<readonly PublicationKeyProvisionCleanup[]> {
    const result = await this.pool.query<{
      publication_ref: string;
      run_id: string;
      user_id: string;
      owner_ref: string;
      claim_token: string;
    }>("SELECT * FROM serve.claim_publication_key_provision_cleanup($1)", [limit]);
    return Object.freeze(result.rows.map((row) => Object.freeze({
      publicationRef: row.publication_ref,
      runId: row.run_id,
      userId: row.user_id,
      ownerRef: row.owner_ref,
      claimToken: row.claim_token
    })));
  }

  async completeKeyProvisionCleanup(
    publicationRef: string,claimToken: string
  ): Promise<boolean> {
    const result = await this.pool.query<{ completed: boolean }>(`
      SELECT serve.complete_publication_key_provision_cleanup($1,$2) AS completed
    `, [publicationRef,claimToken]);
    return result.rows[0]?.completed === true;
  }

  async auditAuthenticatedPreflightDenial(
    input: PublicationPreflightDenialInput
  ): Promise<boolean> {
    const refs = await this.reserveEventRefs({
      userId: input.userId,
      sessionId: input.sessionId,
      runId: null,
      action: "PREFLIGHT_DENIAL",
      grantTokenHash: null
    });
    if (refs === null) return false;
    void input.requestId;
    const result = await this.pool.query<{ appended: boolean }>(`
      SELECT identity.audit_publication_preflight_denial($1,$2,$3,$4,$5) AS appended
    `, [refs.auditId,input.userId,input.sessionId,input.occurredAt,refs.reservationId]);
    return result.rows[0]?.appended === true;
  }

  private async transition(
    prepared: PreparedAuditContext,
    input: Readonly<{
      runId: string;
      userId: string;
      ownerRef: string;
      sessionId: string;
      grantTokenHash: string;
      action: PublicationAction;
      publicationRef: string | null;
      expectedPseudonym: string | null;
      contentCiphertext: CryptoEnvelope | null;
      occurredAt: Date;
    }>
  ): Promise<string | null> {
    void prepared;
    const refs = await this.reserveEventRefs({
      userId: input.userId,
      sessionId: input.sessionId,
      runId: input.runId,
      action: input.action,
      grantTokenHash: input.grantTokenHash
    });
    if (refs === null || refs.visibilityEventId === null || refs.visibilityActorRef === null
      || refs.deniedAuditId === null || refs.deniedAuditActorRef === null
      || refs.deniedAuditTargetRef === null) return null;
    const transition = "core.transition_run_publication($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14)";
    // A debate its person asked to delete is never published, whatever this request read before.
    const result = await this.pool.query<{ publication_ref: string | null }>(`
      SELECT ${input.action === "PUBLISH" ? publishUnlessLeaving("$2::uuid", transition, "NULL") : transition} AS publication_ref
    `, [
      refs.visibilityEventId,input.runId,input.userId,input.ownerRef,input.sessionId,
      input.grantTokenHash,input.action,input.publicationRef,input.expectedPseudonym,
      input.contentCiphertext === null ? null : JSON.stringify(input.contentCiphertext),
      input.occurredAt,refs.auditId,refs.deniedAuditId,refs.reservationId
    ]);
    return result.rows[0]?.publication_ref ?? null;
  }

  async readAuthorPseudonym(runId: string, userId: string, ownerRef: string): Promise<string | null> {
    return crossAccount("X18j", async () => {
      const result = await this.pool.query<{ pseudonym: string }>(`
        SELECT identity_user.pseudonym
        FROM identity."user" AS identity_user
        WHERE identity_user.user_id=$2
          AND identity_user.owner_ref=$3
          AND identity_user.state='active'
          AND core.run_is_owned_by($1,$3,NULL)
      `, [runId, userId, ownerRef]);
      return result.rows[0]?.pseudonym ?? null;
    });
  }

  /**
   * The question's language tag (migration 0072's argument_language_tag) of a
   * run the active user owns, for the public snapshot (spec 2026-09-26
   * §14.3). Operational metadata, not private content: plaintext, kept after
   * erasure, so it needs no content lease. Null for a run that is not theirs.
   */
  async readArgumentLanguageTag(runId: string, userId: string, ownerRef: string): Promise<string | null> {
    const result = await this.pool.query<{ tag: string }>(`
      SELECT run.argument_language_tag AS tag
      FROM core.run AS run
      JOIN identity."user" AS identity_user
        ON identity_user.user_id=$2 AND identity_user.owner_ref=$3
          AND identity_user.state='active'
      WHERE run.run_id=$1
        AND core.run_is_owned_by($1,$3,NULL)
    `, [runId, userId, ownerRef]);
    return result.rows[0]?.tag ?? null;
  }

  /**
   * V4 start step, Task 75d: the reading level a run the active user owns was asked at (its stored `readingLevel`), for the public
   * snapshot, so the public page shows the debate at that level. A level, not private content, read like the language tag above:
   * no content lease. Null for a run that is not theirs or was asked without one; the caller checks the value.
   */
  /**
   * For the public snapshot: hands this pool to `read` only when the active user owns the run (the count of its AI calls,
   * packages/serve run-call-rows.ts); null for another's run.
   */
  async readOwnRun<T>(runId: string, userId: string, ownerRef: string, read: (executor: Pick<Pool, "query">) => Promise<T>): Promise<T | null> {
    const owned = await this.pool.query(`
      SELECT 1
      FROM core.run AS run
      JOIN identity."user" AS identity_user
        ON identity_user.user_id=$2 AND identity_user.owner_ref=$3
          AND identity_user.state='active'
      WHERE run.run_id=$1
        AND core.run_is_owned_by($1,$3,NULL)
    `, [runId, userId, ownerRef]);
    return owned.rows.length === 0 ? null : read(this.pool);
  }

  async readRunReadingLevel(runId: string, userId: string, ownerRef: string): Promise<string | null> {
    const result = await this.pool.query<{ reading_level: string | null }>(`
      SELECT run.depth_params->>'readingLevel' AS reading_level
      FROM core.run AS run
      JOIN identity."user" AS identity_user
        ON identity_user.user_id=$2 AND identity_user.owner_ref=$3
          AND identity_user.state='active'
      WHERE run.run_id=$1
        AND core.run_is_owned_by($1,$3,NULL)
    `, [runId, userId, ownerRef]);
    return result.rows[0]?.reading_level ?? null;
  }

  /**
   * Engine money rule, Task M5 (spec 2026-09-26 §14.4.4): the FLOOR of an
   * answer of a run the active user owns, for the public snapshot — the label
   * and the leading position from the answer's latest disclosure record
   * (migration 0076's serve.serve_disclosure), and whether that label was
   * derived without a margin or a disagreement measure (M5 review, I2: read
   * from its label receipt by the disclosure repository's own rule).
   * Content-free (codes, a node id and a flag), so it needs no content lease.
   * Null for a run that is not theirs, an answer with no record, or a record
   * with no floor; `basisIncomplete` is null when the floor's receipt is
   * missing, which the caller treats as a floor it cannot publish.
   */
  async readAnswerFloor(input: Readonly<{
    runId: string;
    answerId: string;
    userId: string;
    ownerRef: string;
  }>): Promise<Readonly<{ verdictState: string; leadingNodeId: string; basisIncomplete: boolean | null }> | null> {
    const result = await this.pool.query<{
      verdict_state: string | null; leading_node_id: string | null; basis_incomplete: boolean | null;
    }>(`
      SELECT disclosure.floor_verdict_state AS verdict_state,
             disclosure.floor_leading_node_id::text AS leading_node_id,
             ${FLOOR_BASIS_INCOMPLETE_SQL} AS basis_incomplete
      FROM serve.serve_disclosure AS disclosure
      JOIN identity."user" AS identity_user
        ON identity_user.user_id=$3 AND identity_user.owner_ref=$4
          AND identity_user.state='active'
      WHERE disclosure.run_id=$1
        AND disclosure.answer_id=$2
        AND core.run_is_owned_by($1,$4,NULL)
      ORDER BY disclosure.answer_version DESC
      LIMIT 1
    `, [input.runId, input.answerId, input.userId, input.ownerRef]);
    const row = result.rows[0];
    return row === undefined || row.verdict_state === null || row.leading_node_id === null
      ? null
      : Object.freeze({
        verdictState: row.verdict_state, leadingNodeId: row.leading_node_id, basisIncomplete: row.basis_incomplete
      });
  }

  /**
   * Security review F2 (migration 0171): whether a debate of the active user's is a dig, which is never published (0171's owner-scoped
   * identity.read_run_is_dig). A refusal, so it fails closed: true for every debate when the connection is not the owner's (F5's question, asked
   * first); else null when it is not theirs by 0131's ownership rule (another's, erased, inactive), which the grant's check asked before it refuses.
   */
  async readRunIsDig(runId: string, userId: string, ownerRef: string): Promise<boolean | null> {
    const result = await this.pool.query<{ dig: boolean | null }>(`
      SELECT identity.read_run_is_dig(identity_user.owner_ref,$1) AS dig
      FROM identity."user" AS identity_user
      WHERE identity_user.user_id=$2 AND identity_user.owner_ref=$3 AND identity_user.state='active'
    `, [runId, userId, ownerRef]);
    return result.rows[0]?.dig ?? null;
  }

  async readOwnedVisibility(
    runId: string,
    userId: string,
    ownerRef: string
  ): Promise<Readonly<{
    state: "PRIVATE" | "PUBLISHED";
    publicRef: string | null;
    /** Security review F2: a dig, which is never published (the same reader as readRunIsDig). */
    dig: boolean;
    /**
     * A private Free debate the publication check refused (BLOCK or UNSURE): it stays private for good (0189's owner-scoped
     * identity.read_free_debate_refused_by_check). False for every other debate, and when the connection is not the owner's.
     */
    keptPrivate: boolean;
    /**
     * 0206: for a debate kept private, the codes of the check's record that kept it so (identity.read_free_debate_refusal, the same owner
     * questions): its outcome, rules and ground. Null for every other debate, and when the record is not there.
     */
    keptPrivateRecord: RefusalRecord | null;
    /**
     * The owner may press Publish on it: private now, not a dig (read_run_is_dig says false, so never on a connection that is not the
     * owner's), not run on the Free plan (core.run.plan_tier; a Free debate goes public by itself) and finished (its work settled, by
     * the run read's own rule: work exists and none is waiting, running or failed). The dig reader is asked once, for both.
     */
    mayPublish: boolean;
  }> | null> {
    const result = await this.pool.query<{
      state: "PRIVATE" | "PUBLISHED";
      publication_ref: string | null;
      dig: boolean;
      kept_private: boolean;
      may_publish: boolean;
    }>(`
      SELECT COALESCE(latest.state,'PRIVATE') AS state,
        CASE WHEN latest.state='PUBLISHED' THEN latest.publication_ref ELSE NULL END AS publication_ref,
        dig_read.is_dig IS TRUE AS dig,
        COALESCE(latest.state,'PRIVATE')='PRIVATE'
          AND identity.read_free_debate_refused_by_check($3,run.run_id) IS TRUE AS kept_private,
        COALESCE(latest.state,'PRIVATE')='PRIVATE'
          AND dig_read.is_dig IS FALSE
          AND run.plan_tier IS DISTINCT FROM 'free'
          AND EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id=run.run_id)
          AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id=run.run_id
            AND work.state IN ('READY','CLAIMED','FAILED')) AS may_publish
      FROM core.run AS run
      JOIN identity."user" AS identity_user
        ON identity_user.user_id=$2 AND identity_user.owner_ref=$3
          AND identity_user.state='active'
      CROSS JOIN LATERAL (SELECT identity.read_run_is_dig($3,run.run_id) AS is_dig) AS dig_read
      LEFT JOIN LATERAL (
        SELECT event.state,event.publication_ref
        FROM core.run_visibility_event AS event
        WHERE event.run_id=run.run_id
        ORDER BY event.at_seq DESC LIMIT 1
      ) AS latest ON true
      WHERE run.run_id=$1 AND core.run_is_owned_by(run.run_id,$3,NULL)
    `, [runId, userId, ownerRef]);
    const row = result.rows[0];
    // 0206: why, read on its own after the read above, and only for a debate kept private. A reason that cannot be read is no reason:
    // the owner is still told the debate was kept private, never a failed read.
    const keptPrivateRecord = row === undefined || !row.kept_private ? null : await this.pool.query<{ record: RefusalRecord | null }>(
      "SELECT identity.read_free_debate_refusal($1,$2) AS record", [ownerRef, runId]).then((read) => read.rows[0]?.record ?? null, () => null);
    return row === undefined ? null : Object.freeze({
      state: row.state,
      publicRef: row.publication_ref,
      dig: row.dig,
      keptPrivate: row.kept_private,
      keptPrivateRecord,
      mayPublish: row.may_publish
    });
  }

  async publish(input: PublishTransitionInput): Promise<boolean> {
    if (!await this.preflightGrant(input, "PUBLISH")) return false;
    const preparedAudit = await this.prepareAuditContext(input.source);
    return await this.transition(preparedAudit, {
      ...input,
      action: "PUBLISH",
      publicationRef: input.publicationRef,
      expectedPseudonym: input.expectedPseudonym,
      contentCiphertext: input.contentCiphertext
    }) === input.publicationRef;
  }

  async unpublish(input: PublicationTransitionInput): Promise<string | null> {
    if (!await this.preflightGrant(input, "UNPUBLISH")) return null;
    const preparedAudit = await this.prepareAuditContext(input.source);
    return this.transition(preparedAudit, {
      ...input,
      action: "UNPUBLISH",
      publicationRef: null,
      expectedPseudonym: null,
      contentCiphertext: null
    });
  }

  async claimKeyCleanup(limit = 100): Promise<readonly PublicationKeyCleanupClaim[]> {
    const result = await this.pool.query<{
      publication_ref: string;
      claim_token: string;
    }>("SELECT * FROM serve.claim_publication_key_cleanup($1)", [limit]);
    return Object.freeze(result.rows.map((row) => Object.freeze({
      publicationRef: row.publication_ref,
      claimToken: row.claim_token
    })));
  }

  async completeKeyCleanup(
    publicationRef: string,
    claimToken: string,
    destroyResult: "DESTROYED" | "ALREADY_ABSENT"
  ): Promise<boolean> {
    const result = await this.pool.query<{ completed: boolean }>(
      "SELECT serve.complete_publication_key_cleanup($1,$2,$3) AS completed",
      [publicationRef, claimToken, destroyResult]
    );
    return result.rows[0]?.completed === true;
  }

  /**
   * NV-21: `executor` is the public read's lease connection (withContentLease, "shared"), so the read holds one pooled
   * connection, not two. Row-level security S01 (X10): the statement runs inside the X10 frame, so on the pool it goes to
   * the cross-account target; a shared lease is taken on that same target (withContentLease), so on its connection the
   * read sees every account's published snapshot too.
   */
  async readPublic(
    publicationRef: string,
    executor: Pick<PoolClient, "query"> = this.pool
  ): Promise<PublicSnapshotRecord | null> {
    return crossAccount("X10", async () => {
      // The author is the account of the debate's latest ownership record, the rule the publish transition checks.
      const result = await executor.query<{
        publication_ref: string;
        run_id: string;
        content_ciphertext: CryptoEnvelope;
        created_at: Date;
        author_pseudonym: string | null;
      }>(`
        SELECT snapshot.publication_ref,snapshot.run_id,
          snapshot.content_ciphertext,snapshot.created_at,
          (SELECT identity_user.pseudonym
           FROM identity."user" AS identity_user
           WHERE identity_user.owner_ref=(
             SELECT ownership.owner_ref FROM core.run_ownership_event AS ownership
             WHERE ownership.run_id=snapshot.run_id
             ORDER BY ownership.at_seq DESC LIMIT 1
           )) AS author_pseudonym
        FROM serve.publication_snapshot AS snapshot
        WHERE snapshot.publication_ref=$1
          AND core.run_is_published(snapshot.run_id,snapshot.publication_ref)
      `, [publicationRef]);
      const row = result.rows[0];
      return row === undefined ? null : Object.freeze({
        publicationRef: row.publication_ref,
        runId: row.run_id,
        contentCiphertext: row.content_ciphertext,
        createdAt: row.created_at,
        authorPseudonym: row.author_pseudonym
      });
    });
  }

  async revalidatePublic(
    runId: string,
    publicationRef: string,
    executor: Pick<PoolClient, "query"> = this.pool
  ): Promise<boolean> {
    return crossAccount("X10", async () => {
      const result = await executor.query<{ published: boolean }>(`
        SELECT core.run_is_published($1,$2) AS published
      `, [runId, publicationRef]);
      return result.rows[0]?.published === true;
    });
  }

  /**
   * One page of the public list. With `languages` (design of 11 Dec 2026, the Debates library's languages), 0249's reads instead:
   * the page in those languages only, each debate's language (the one saved with it, its first part), the total in those
   * languages, and every language that has public debates with how many. Without, 0232's read alone, as before.
   */
  async listPublicRefs(limit: number, offset: number, languages?: readonly string[]): Promise<Readonly<{
    refs: readonly string[];
    total: number;
    upvotes: Readonly<Record<string, number>>;
    languageOf?: Readonly<Record<string, string>>;
    languages?: readonly Readonly<{ code: string; total: number }>[];
  }>> {
    return crossAccount("X10", async () => {
      let refs: readonly string[];
      let total: number;
      let byLanguage: Readonly<{ languageOf: Readonly<Record<string, string>>; languages: readonly Readonly<{ code: string; total: number }>[] }> | null = null;
      if (languages === undefined) {
        // 0232's list, kept current by the database: one page of the debates public now and not held, newest first, and the
        // stored total, whatever the number of debates on the site. One row with no id when the page is empty.
        const result = await this.pool.query<{ publication_ref: string | null; total: string }>(
          `SELECT listing.publication_ref,listing.total::text AS total
           FROM serve.read_public_listing($1,$2) WITH ORDINALITY AS listing(publication_ref,total,place)
           ORDER BY listing.place`,
          [limit, offset]);
        refs = Object.freeze(result.rows.flatMap((row) => row.publication_ref === null
          ? [] : [row.publication_ref]));
        total = Number(result.rows[0]?.total ?? 0);
      } else {
        // 0249's page: the same list, only the debates in those languages, each with its language. One row with no id when empty.
        const result = await this.pool.query<{ publication_ref: string | null; language: string | null; total: string }>(
          `SELECT listing.publication_ref,listing.language,listing.total::text AS total
           FROM serve.read_public_listing_in($1::text[],$2,$3) WITH ORDINALITY AS listing(publication_ref,language,total,place)
           ORDER BY listing.place`,
          [[...languages], limit, offset]);
        const languageOf: Record<string, string> = {};
        refs = Object.freeze(result.rows.flatMap((row) => {
          if (row.publication_ref === null || row.language === null) return [];
          languageOf[row.publication_ref] = row.language;
          return [row.publication_ref];
        }));
        total = Number(result.rows[0]?.total ?? 0);
        // Every language with public debates now, and how many: the chips' counts and the languages a reader may add.
        const counted = await this.pool.query<{ language: string; total: string }>(
          `SELECT counted.language,counted.total::text AS total
           FROM serve.read_public_listing_languages() WITH ORDINALITY AS counted(language,total,place)
           ORDER BY counted.place`);
        byLanguage = Object.freeze({
          languageOf: Object.freeze(languageOf),
          languages: Object.freeze(counted.rows.map((row) => Object.freeze({ code: row.language, total: Number(row.total) })))
        });
      }
      const upvotes: Record<string, number> = {};
      if (refs.length > 0) {
        // The count is 0194's and the cross-account marker's alone, so it is read here on the system login and not by the request login.
        const counted = await this.pool.query<{ value: readonly Readonly<{ publication_ref: string; upvotes: number }>[] | null }>(
          "SELECT identity.read_public_debate_upvote_counts($1::uuid[]) AS value", [[...refs]]);
        for (const entry of counted.rows[0]?.value ?? []) upvotes[entry.publication_ref] = entry.upvotes;
      }
      return Object.freeze({ refs, total, upvotes: Object.freeze(upvotes), ...(byLanguage ?? {}) });
    });
  }

  /**
   * The public page's upvote count (owner, 30 Nov 2026: the count on the page's byline): 0194's count reader for this one
   * debate, the list's reader above asked for a list of one. Row-level security (X10): the count is the cross-account
   * marker's alone (every account's votes), so it runs in the X10 frame, on the API's system login, as the list's count does.
   * Its own statement, never part of readPublic's, so the page is read whether or not its count can be. Null when the debate
   * is not public now (0194 leaves such a page out); a failed read rejects, and the API then sends the page without a count.
   */
  async readPublicUpvoteCount(publicationRef: string): Promise<number | null> {
    return crossAccount("X10", async () => {
      const counted = await this.pool.query<{ value: readonly Readonly<{ publication_ref: string; upvotes: number }>[] | null }>(
        "SELECT identity.read_public_debate_upvote_counts($1::uuid[]) AS value", [[publicationRef]]);
      // The database writes the reference in its own lower-case form.
      const entry = (counted.rows[0]?.value ?? []).find((row) => row.publication_ref === publicationRef.toLowerCase());
      return entry === undefined ? null : entry.upvotes;
    });
  }
}
