-- 0248 · The person's Delete refuses a dig, but a refused one or a certain orphan with nothing dug from it
-- (migrations/lineage/README.md "A dig is deleted alone only when the rule allows it (0248)").
--
-- Plain words. A dig is part of its debate: deleting the debate deletes its digs (0247), and a person cannot delete one dig on its
-- own. Until this step the person's Delete erased any private run the person owned, a dig too, so a dig whose text is on a public
-- page could be deleted alone (its run went, its text stayed on the page without the person's name) and a dig of the person's own
-- private debate could be deleted alone as well. From this step the Delete goes through one new entry point that decides, inside the
-- same transaction as the deletion and under the run's lock, before the one-time confirmation is used:
--
--   * Whether the run is a dig, from facts only the server writes, on the run or on any of its re-admitted copies (0123's chain):
--     a dig's own mark (0171's identity.dig_run, written by the statement that creates a dig's run), a public contribution
--     (0137's identity.public_contribution, written when a dig joined a public debate), or a carry-on binding (0163's
--     identity.run_execution_binding.carry_on_parent_run_id, written by a carry-on dig's key provision). Never 0131's dig link: a
--     signed-in page may link any two of its own debates (identity.record_dig_link), so a link alone makes nothing a dig, and
--     taking one away makes no dig a plain debate.
--   * A run that is no dig goes on exactly as before: 0247's prepare, which also takes the debate's digs.
--   * A dig may be deleted alone in two cases only. (a) Its contribution is the person's and the AI check refused it (outcome
--     REFUSED, "kept private" on the page), for every contribution of its chain. (b) It is an orphan the server can prove: no
--     contribution row at all, at least one carry-on parent, and every run of every such parent's chain is gone (its run row is
--     not there, or it carries the tombstone of a finished erasure). A dig known only by its mark names no parent, so it is never
--     a certain orphan and stays.
--   * In both cases, only when nothing was dug from it: no run that carries the mark and that one of 0247's records names as dug
--     from a run of its chain (a link, a place in an investigation, picks, a rewrite turn), no carry-on binding naming a run of its
--     chain whose run exists or is still being made (its key provision waits), and no public contribution naming a run of its
--     chain as parent; a child already erased (its tombstone) does not count. A browser-written link to an unmarked run counts for
--     nothing either way.
--   * Every other dig, and every read of the rule that fails, answers DIG_NOT_DELETABLE: nothing is marked, nothing deleted, and
--     the confirmation is not used. A read that failed adds a code (the raise's own name, else its SQLSTATE), never data.
--
-- The locks are 0247's and 0123's, taken first and in their order: the run's private-content lease (tried), the person's security
-- subject (tried) and the run's row (NOWAIT). Any of them not free answers CONTENDED with nothing spent, as 0123 does. The security
-- subject is the lock a carry-on dig's key provision takes before it writes its binding (0163), so while the rule reads, no carry-on
-- dig of this run can be begun, and one begun before is seen. 0247's prepare is then called unchanged in the same transaction; it
-- takes the same locks again (an advisory lock and a row lock the transaction holds already are granted at once).
--
-- Resume, finalize and the end-of-debate check's deletion are not touched, and the API keeps calling 0247's resume before this
-- prepare: a deletion marked before this step (or before the rule refuses its run now) is finished by resume and finalize as before.
-- Deleting an account does not come here.
--
--   erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)   the person's Delete (erasure login)
--
-- It lives in a schema of its own, erasure_dig_rule, owned by the migration executor as 0247's erasure_digs is: the release before
-- counts every function the erasure login may run in identity, core, serve, erasure_reconcile and erasure_digs when it starts, and
-- would refuse to start with one more there. It never looks in erasure_dig_rule; the release that calls it counts and pins it there.
-- No question, answer or report text is read or written here: ids, owners, outcomes, states and times.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new schema and one new function in it, which the release before never calls or counts. No
--                   earlier table, function, trigger, CHECK or grant changes: 0247's prepare is called unchanged.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: the schema made only when missing, CREATE OR REPLACE FUNCTION of a name no earlier migration
-- defines.

CREATE SCHEMA IF NOT EXISTS erasure_dig_rule;
GRANT USAGE ON SCHEMA erasure_dig_rule TO debateai_erasure_runtime;

-- 1. The person's Delete, with the rule for a dig ----------------------------------------------------------------------------------
-- 0178's opaque preauthorization first, as 0247 repeats it (nothing locked before it answers); then the locks; then the rule; then
-- 0247's prepare unchanged. Answers 0247's rows, or DIG_NOT_DELETABLE (with a code only when a read failed), NOT_FOUND or CONTENDED.
CREATE OR REPLACE FUNCTION erasure_dig_rule.prepare_private_run_erasure_checked(
  p_run_id uuid,
  p_user_id uuid,
  p_owner_ref uuid,
  p_session_id uuid,
  p_grant_token_hash text
)
RETURNS TABLE(outcome text, erasure_id uuid, failure_code text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_chain uuid[];
  v_parents uuid[];
  v_deletable boolean;
BEGIN
  v_chain := core.private_erasure_run_chain(p_run_id);
  -- 0178's preauthorization (0178:1329-1361), as 0247 repeats it: nothing is locked before it answers.
  IF NOT EXISTS (
    SELECT 1
    FROM identity."user" AS account
    JOIN identity.session AS session
      ON session.user_id=account.user_id
     AND session.session_id=p_session_id
    JOIN identity.step_up_grant AS step_grant
      ON step_grant.user_id=account.user_id
     AND step_grant.session_id=session.session_id
    WHERE account.user_id=p_user_id
      AND account.owner_ref=p_owner_ref
      AND account.state='active'
      AND session.revoked_at IS NULL
      AND session.idle_expires_at>v_now
      AND LEAST(session.absolute_expires_at,session.created_at+interval '720 hours')>GREATEST(v_now,clock_timestamp())
      AND step_grant.token_hash=p_grant_token_hash
      AND step_grant.action='DELETE_PRIVATE_DEBATE'
      AND step_grant.target_run_id=ANY(v_chain)
      AND step_grant.target_account_id IS NULL
      AND step_grant.consumed_at IS NULL
      AND step_grant.issued_at<=v_now
      AND step_grant.expires_at>v_now
      AND p_owner_ref=(
        SELECT ownership.owner_ref FROM core.run_ownership_event AS ownership
        WHERE ownership.run_id=p_run_id ORDER BY ownership.at_seq ASC LIMIT 1
      )
      AND p_owner_ref=(
        SELECT ownership.owner_ref FROM core.run_ownership_event AS ownership
        WHERE ownership.run_id=p_run_id ORDER BY ownership.at_seq DESC LIMIT 1
      )
  ) THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
  -- The locks 0247 and 0123 take, in their order, none waited for.
  BEGIN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('debateai:run-content-lease:v1:'||p_run_id::text,0))
      OR NOT pg_try_advisory_xact_lock(hashtextextended('identity:security-subject:'||p_user_id::text,0)) THEN
      RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,NULL::text; RETURN;
    END IF;
    PERFORM 1 FROM core.run AS run WHERE run.run_id=p_run_id FOR UPDATE NOWAIT;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid,NULL::text; RETURN;
    END IF;
  EXCEPTION WHEN lock_not_available THEN
    RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,NULL::text; RETURN;
  END;
  -- The rule, read under those locks. Any failure of a read refuses: nothing is marked and the confirmation stays unused.
  BEGIN
    v_chain := core.private_erasure_run_chain(p_run_id);
    IF EXISTS (SELECT 1 FROM identity.dig_run AS mark WHERE mark.run_id=ANY(v_chain))
      OR EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id=ANY(v_chain))
      OR EXISTS (SELECT 1 FROM identity.run_execution_binding AS binding
        WHERE binding.run_id=ANY(v_chain) AND binding.carry_on_parent_run_id IS NOT NULL)
    THEN
      v_parents := ARRAY(
        SELECT DISTINCT binding.carry_on_parent_run_id FROM identity.run_execution_binding AS binding
        WHERE binding.run_id=ANY(v_chain) AND binding.carry_on_parent_run_id IS NOT NULL
        ORDER BY binding.carry_on_parent_run_id
      );
      IF EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id=ANY(v_chain)) THEN
        -- (a) A dig on a public debate: every contribution of its chain is the person's and refused by the check.
        v_deletable := NOT EXISTS (
          SELECT 1 FROM identity.public_contribution AS contribution
          WHERE contribution.dig_run_id=ANY(v_chain)
            AND (contribution.outcome IS DISTINCT FROM 'REFUSED' OR contribution.owner_ref IS DISTINCT FROM p_owner_ref)
        );
      ELSE
        -- (b) A certain orphan: a carry-on parent is named, and every run of every such parent's chain is gone.
        v_deletable := cardinality(v_parents)>0 AND NOT EXISTS (
          SELECT 1
          FROM unnest(v_parents) AS parent(run_id)
          CROSS JOIN LATERAL unnest(ARRAY[parent.run_id]||core.private_erasure_run_chain(parent.run_id)) AS member(run_id)
          WHERE EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id=member.run_id)
            AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id=member.run_id)
        );
      END IF;
      -- In both cases nothing was dug from it: no marked child by 0247's records, no carry-on child made or being made, no public
      -- contribution under it. A child already erased does not count.
      v_deletable := v_deletable
        AND NOT EXISTS (
          SELECT 1 FROM (
            SELECT link.child_run_id FROM identity.dig_link AS link WHERE link.parent_run_id=ANY(v_chain)
            UNION SELECT member.run_id FROM identity.investigation_member AS member WHERE member.parent_run_id=ANY(v_chain)
            UNION SELECT picks.run_id FROM identity.dig_pick_set AS picks WHERE picks.parent_run_id=ANY(v_chain)
            UNION SELECT turn.run_id FROM identity.path_rewrite_turn AS turn WHERE turn.parent_run_id=ANY(v_chain)
          ) AS edge(run_id)
          WHERE edge.run_id<>ALL(v_chain)
            AND EXISTS (SELECT 1 FROM identity.dig_run AS mark WHERE mark.run_id=edge.run_id)
            AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id=edge.run_id)
        )
        AND NOT EXISTS (
          SELECT 1 FROM identity.run_execution_binding AS child
          WHERE child.carry_on_parent_run_id=ANY(v_chain) AND child.run_id<>ALL(v_chain)
            AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id=child.run_id)
            AND (EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id=child.run_id)
              OR EXISTS (SELECT 1 FROM core.run_key_provision_intent AS provision WHERE provision.run_id=child.run_id))
        )
        AND NOT EXISTS (
          SELECT 1 FROM identity.public_contribution AS below
          WHERE below.parent_run_id=ANY(v_chain) AND below.dig_run_id<>ALL(v_chain)
            AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id=below.dig_run_id)
        );
      IF v_deletable IS NOT TRUE THEN
        RETURN QUERY SELECT 'DIG_NOT_DELETABLE'::text,NULL::uuid,NULL::text; RETURN;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN QUERY SELECT 'DIG_NOT_DELETABLE'::text,NULL::uuid,
      CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,63}$' THEN SQLERRM ELSE SQLSTATE END;
    RETURN;
  END;
  RETURN QUERY
    SELECT delegated.outcome,delegated.erasure_id,delegated.failure_code
    FROM erasure_digs.prepare_private_run_erasure_with_digs(p_run_id,p_user_id,p_owner_ref,p_session_id,p_grant_token_hash) AS delegated;
END;
$$;

-- 2. Grants ----------------------------------------------------------------------------------------------------------------------
-- The entry point is the erasure login's, as 0247's prepare is; the schema's USAGE is granted above.
REVOKE ALL ON FUNCTION erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text) TO debateai_erasure_runtime;

-- 3. What this step promises, checked when it applies -------------------------------------------------------------------------------
-- The function and its schema share one owner, the migration executor (0247's erasure_digs's owner), which also owns what it calls
-- (0247's prepare, 0123's chain reader); it is a definer with the pinned path; it is the erasure login's and no other role's of the
-- erasure witness's forbidden list; the schema holds no table.
DO $dig_deleted_alone_rule$
DECLARE
  v_owner oid := (SELECT role.oid FROM pg_catalog.pg_roles AS role WHERE role.rolname=current_user);
  v_entry text := 'erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)';
  v_called text[] := ARRAY[
    'erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)',
    'core.private_erasure_run_chain(uuid)'];
  v_signature text;
  v_role text;
BEGIN
  IF to_regnamespace('erasure_dig_rule') IS NULL
    OR (SELECT namespace.nspowner FROM pg_catalog.pg_namespace AS namespace WHERE namespace.oid=to_regnamespace('erasure_dig_rule'))<>v_owner
    OR NOT has_schema_privilege('debateai_erasure_runtime',to_regnamespace('erasure_dig_rule'),'USAGE')
    OR has_schema_privilege('debateai_runtime',to_regnamespace('erasure_dig_rule'),'USAGE')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS relation WHERE relation.relnamespace=to_regnamespace('erasure_dig_rule'))
    OR (SELECT count(*) FROM pg_catalog.pg_proc AS procedure WHERE procedure.pronamespace=to_regnamespace('erasure_dig_rule'))<>1
  THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_DELETED_ALONE_RULE_0248_DRIFT';
  END IF;
  IF to_regprocedure(v_entry) IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS procedure
    WHERE procedure.oid=to_regprocedure(v_entry) AND procedure.proowner=v_owner AND procedure.prosecdef
      AND procedure.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
  ) OR NOT has_function_privilege('debateai_erasure_runtime',v_entry,'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_DELETED_ALONE_RULE_0248_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public','debateai_runtime','debateai_authorization_runtime','debateai_publication_cleanup',
    'debateai_content_provision','debateai_replay'] LOOP
    IF has_function_privilege(v_role,v_entry,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_DELETED_ALONE_RULE_0248_DRIFT';
    END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY v_called LOOP
    IF to_regprocedure(v_signature) IS NULL OR NOT has_function_privilege(v_owner,v_signature,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_DELETED_ALONE_RULE_0248_DRIFT';
    END IF;
  END LOOP;
END $dig_deleted_alone_rule$;
