-- 0247 · Deleting a private debate also deletes every dig made from it (migrations/lineage/README.md "Deleting a debate takes its
-- digs (0247)").
--
-- Plain words. A dig is its own run with its own key, tied to the debate it was dug from only by account-side records (0131's dig
-- link, 0133's place in the investigation, 0135's picks, 0134's path rewrite turn, 0163's carry-on binding). Until this step the
-- person's Delete erased the debate and its re-admitted copies only (0123's chain), and the forget functions then removed those
-- records, so each dig survived as a readable private run that nothing listed any more. From this step the deletion finds the
-- debate's digs, at every level and with each dig's own re-admitted copies, BEFORE anything is forgotten, and marks every one of them
-- in the same transaction that marks the debate, under the same one-time confirmation. Each marked dig is then finished exactly as
-- a run of the debate is: its key destroyed, its tombstone and audit row written, its own records forgotten, by the request or by
-- the background pass. The end-of-debate check's deletion of a private debate does the same with its own bindings.
--
-- What counts as a dig of the debate, and what is left alone, is decided in one place (erasure_digs.private_erasure_dig_runs):
-- a run some record names as dug from a run already found, that carries a dig's own mark (0171's identity.dig_run, which the
-- statement that creates a dig's run writes and no login can write), that is an encrypted run, whose first and latest ownership
-- events both name the debate's owner, that was never published and that is no public contribution. A record alone proves nothing:
-- a signed-in page can link two of its own debates (0131's record_dig_link), and a debate so linked is not a dig and is never
-- taken. Another account's run, anything ever public and a public contribution are never marked, locked or read further: they are
-- excluded, never a reason to refuse. A dig deleted alone (the run named is a dig, or a re-admitted copy of one) takes no other
-- run, as before. The check's deletion of a debate that was ever public takes no dig either: that path is left as it was.
--
--   erasure_digs.private_erasure_dig_runs(uuid[],uuid)      the digs of a set of runs (no login's; ids only)
--   erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid)
--                                                                 locks the digs found, never waiting, and answers the ones still to
--                                                                 mark (no login's)
--   erasure_digs.prepare_private_run_erasure_with_digs(...)  the person's Delete: 0178's entry point, then 0123's prepare, then
--                                                                 the digs, all or nothing
--   erasure_digs.resume_private_run_erasure_with_digs(...)   0123's resume, then the digs still pending under the same grant
--   erasure_digs.finalize_private_run_erasure_with_digs(...) 0123's finalize for a run of the debate; for a dig, the same body
--                                                                 with one grant check of its own
--   erasure_digs.prepare_synthesis_check_erasures_with_digs(integer)
--                                                                 0126's prepare, and a private debate's digs with it
-- No question, answer or report text is read or written here: ids, owners, states and times.
--
-- They live in a schema of their own, erasure_digs, owned by the migration executor as 0178's erasure_reconcile is: the release
-- before counts every function the erasure login may run in identity, core, serve and erasure_reconcile when it starts, and would
-- refuse to start with four more there. It never looks in erasure_digs; the release that calls these counts and pins them there.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new schema and six new functions in it, which the release before never calls or counts. No
--                   earlier table, function, trigger, CHECK or grant changes: 0123's prepare, resume and finalize and 0126's
--                   prepare and finalize are called unchanged by the new ones.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: the schema made only when missing, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines.

CREATE SCHEMA IF NOT EXISTS erasure_digs;
GRANT USAGE ON SCHEMA erasure_digs TO debateai_erasure_runtime;

-- 1. The digs of a set of runs ---------------------------------------------------------------------------------------------------
-- Generation by generation from p_runs: every run that one of the five records names as dug from a run already found, kept only when
-- it carries a dig's own mark (identity.dig_run), is the owner's encrypted run, never published and no public contribution; then
-- each kept dig's own re-admitted copies (0123's chain), each under the same rule, its mark included. An excluded run is not followed
-- further. A dig erased before (deleted alone, or by an earlier deletion) has lost its mark and its links with its own erasure: it is
-- neither taken again nor followed, so what was dug from it stays as that earlier deletion left it. At most 64 generations (ten
-- dig levels, each with its copies) and 1024 runs: past either the function refuses, so a deletion never goes ahead on a list it
-- could not finish. STABLE: it reads only. No login may call it; the definers below call it as its owner.
CREATE OR REPLACE FUNCTION erasure_digs.private_erasure_dig_runs(p_runs uuid[], p_owner_ref uuid)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_seen uuid[] := COALESCE(p_runs, ARRAY[]::uuid[]);
  v_generation uuid[] := COALESCE(p_runs, ARRAY[]::uuid[]);
  v_found uuid[] := ARRAY[]::uuid[];
  v_children uuid[];
  v_copies uuid[];
  v_child uuid;
  v_hops integer := 0;
BEGIN
  IF p_owner_ref IS NULL OR cardinality(v_generation) = 0 THEN
    RETURN ARRAY[]::uuid[];
  END IF;
  LOOP
    v_children := ARRAY(
      SELECT DISTINCT edge.run_id FROM (
        SELECT link.child_run_id FROM identity.dig_link AS link WHERE link.parent_run_id = ANY(v_generation)
        UNION SELECT member.run_id FROM identity.investigation_member AS member WHERE member.parent_run_id = ANY(v_generation)
        UNION SELECT picks.run_id FROM identity.dig_pick_set AS picks WHERE picks.parent_run_id = ANY(v_generation)
        UNION SELECT turn.run_id FROM identity.path_rewrite_turn AS turn WHERE turn.parent_run_id = ANY(v_generation)
        UNION SELECT binding.run_id FROM identity.run_execution_binding AS binding
          WHERE binding.carry_on_parent_run_id = ANY(v_generation)
      ) AS edge(run_id)
      WHERE edge.run_id <> ALL(v_seen)
      ORDER BY edge.run_id
    );
    -- Each kept dig, then its own re-admitted copies, each under the same rule.
    v_generation := ARRAY[]::uuid[];
    FOREACH v_child IN ARRAY v_children LOOP
      CONTINUE WHEN v_child = ANY(v_seen) OR v_child = ANY(v_generation);
      v_copies := ARRAY(
        SELECT copy.run_id FROM unnest(ARRAY[v_child] || core.private_erasure_run_chain(v_child)) AS copy(run_id)
        WHERE copy.run_id <> ALL(v_seen) AND copy.run_id <> ALL(v_generation)
          AND EXISTS (SELECT 1 FROM identity.dig_run AS mark WHERE mark.run_id = copy.run_id)
          AND NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = copy.run_id)
          AND EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = copy.run_id AND run.content_encryption_version = 1)
          AND p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event
            WHERE event.run_id = copy.run_id ORDER BY event.at_seq ASC LIMIT 1)
          AND p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event
            WHERE event.run_id = copy.run_id ORDER BY event.at_seq DESC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM core.run_visibility_event AS event
            WHERE event.run_id = copy.run_id AND event.state = 'PUBLISHED')
          AND NOT EXISTS (SELECT 1 FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id = copy.run_id)
          AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = copy.run_id)
        GROUP BY copy.run_id
        ORDER BY copy.run_id
      );
      -- The dig itself must pass the rule; its copies follow it only then.
      CONTINUE WHEN NOT v_child = ANY(v_copies);
      v_generation := v_generation || v_copies;
    END LOOP;
    v_seen := v_seen || v_children;
    EXIT WHEN cardinality(v_generation) = 0;
    v_seen := v_seen || v_generation;
    v_found := v_found || v_generation;
    v_hops := v_hops + 1;
    IF v_hops > 64 OR cardinality(v_found) > 1024 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'PRIVATE_ERASURE_DIGS_UNBOUNDED';
    END IF;
  END LOOP;
  RETURN v_found;
END;
$$;

-- 2. Locking the digs found -----------------------------------------------------------------------------------------------------
-- Called inside a prepare, after the debate's own runs are locked and before anything of a dig is written. Never waits: any lock it
-- cannot take at once raises lock_not_available (55P03), which the caller turns into CONTENDED, rolling back everything it did. In
-- this order: a carry-on dig of one of p_parents whose run is still being made (its key provision waits; the run does not exist
-- yet), so it would appear after the deletion; each dig's run row, in id order; each dig's owner read again under that lock (a dig
-- that changed hands meanwhile is dropped, never touched); each dig's private-content lease (0040's namespace, as 0123 tries the
-- chain's); a publication key being provisioned for one; a publication copy whose key is not destroyed yet. Answers the digs still
-- to mark: neither erased nor marked already.
CREATE OR REPLACE FUNCTION erasure_digs.private_erasure_lock_digs(p_parents uuid[], p_digs uuid[], p_owner_ref uuid)
RETURNS uuid[]
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_digs uuid[] := ARRAY(SELECT DISTINCT dig.run_id FROM unnest(COALESCE(p_digs, ARRAY[]::uuid[])) AS dig(run_id)
    WHERE dig.run_id IS NOT NULL ORDER BY dig.run_id);
  v_dig uuid;
BEGIN
  IF EXISTS (
    SELECT 1 FROM identity.run_execution_binding AS binding
    JOIN core.run_key_provision_intent AS provision ON provision.run_id = binding.run_id
    WHERE binding.carry_on_parent_run_id = ANY(COALESCE(p_parents, ARRAY[]::uuid[]) || v_digs)
      AND NOT EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = binding.run_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'lock_not_available', MESSAGE = 'PRIVATE_ERASURE_DIG_BEING_MADE';
  END IF;
  IF cardinality(v_digs) = 0 THEN
    RETURN ARRAY[]::uuid[];
  END IF;
  PERFORM 1 FROM core.run AS run WHERE run.run_id = ANY(v_digs) ORDER BY run.run_id FOR UPDATE NOWAIT;
  v_digs := ARRAY(
    SELECT dig.run_id FROM unnest(v_digs) AS dig(run_id)
    WHERE p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event
        WHERE event.run_id = dig.run_id ORDER BY event.at_seq ASC LIMIT 1)
      AND p_owner_ref = (SELECT event.owner_ref FROM core.run_ownership_event AS event
        WHERE event.run_id = dig.run_id ORDER BY event.at_seq DESC LIMIT 1)
    ORDER BY dig.run_id
  );
  FOREACH v_dig IN ARRAY v_digs LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended('debateai:run-content-lease:v1:' || v_dig::text, 0)) THEN
      RAISE EXCEPTION USING ERRCODE = 'lock_not_available', MESSAGE = 'PRIVATE_ERASURE_DIG_IN_USE';
    END IF;
  END LOOP;
  PERFORM 1 FROM serve.publication_key_provision_intent AS provision WHERE provision.run_id = ANY(v_digs) FOR UPDATE NOWAIT;
  IF FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'lock_not_available', MESSAGE = 'PRIVATE_ERASURE_DIG_PUBLICATION_PENDING';
  END IF;
  v_digs := ARRAY(
    SELECT dig.run_id FROM unnest(v_digs) AS dig(run_id)
    WHERE NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = dig.run_id)
      AND NOT EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id = dig.run_id)
    ORDER BY dig.run_id
  );
  IF EXISTS (
    SELECT 1 FROM serve.publication_snapshot AS snapshot
    LEFT JOIN serve.publication_key_cleanup_intent AS cleanup
      ON cleanup.publication_ref = snapshot.publication_ref AND cleanup.completed_at IS NOT NULL
    WHERE snapshot.run_id = ANY(v_digs) AND cleanup.publication_ref IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'lock_not_available', MESSAGE = 'PRIVATE_ERASURE_DIG_PUBLICATION_PENDING';
  END IF;
  RETURN v_digs;
END;
$$;

-- 3. The person's Delete ---------------------------------------------------------------------------------------------------------
-- 0178's entry point (its opaque preauthorization, then the named run's lease tried), then 0123's prepare unchanged, which checks
-- the grant again under its locks, consumes it once and marks the debate's own runs. Then, only when that prepare answered PREPARED
-- and no run of the debate is a dig (identity.run_is_dig: a dig deleted alone takes no other run, as before), the digs: found from
-- the debate's runs as the chain reads them now, under the locks 0123 took (so before any of their records is forgotten), locked by
-- private_erasure_lock_digs, and each marked as 0123 marks a run of the chain: four refs in the tombstone registry, the audit
-- binding under the same grant and session, the cleanup intent, the attestation secret deleted. Every dig's binding carries the
-- created_at of the debate's own bindings (the instant 0123's prepare marked them): that is how resume and finalize know a dig was
-- marked by the very prepare that consumed this grant for this debate. All of it is one subtransaction: a dig that cannot be locked
-- at once rolls back the debate's marks and the grant's consumption too, and the answer is CONTENDED with nothing spent, as 0123's
-- own contention answers. Any other failure of the digs' part (more digs than the limit, a dig without its attestation secret, a
-- broken chain) rolls back the same way and answers DIGS_UNRESOLVED with a code naming it (the raise's own name, else its SQLSTATE,
-- never a message with data in it): nothing is deleted, and the API logs it.
CREATE OR REPLACE FUNCTION erasure_digs.prepare_private_run_erasure_with_digs(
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
  v_failure text;
  v_outcome text;
  v_erasure_id uuid;
  v_grant_id uuid;
  v_marked_at timestamptz;
  v_audit_token uuid;
  v_digs uuid[];
  v_dig uuid;
  v_attempt integer;
  v_request_ref uuid;
  v_audit_id uuid;
  v_audit_actor_ref uuid;
  v_audit_target_ref uuid;
  v_cleanup_publication_refs uuid[];
BEGIN
  v_chain := core.private_erasure_run_chain(p_run_id);
  -- 0178's preauthorization (0178:1329-1361) unchanged: nothing is locked before it answers.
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
  IF NOT pg_try_advisory_xact_lock(hashtextextended('debateai:run-content-lease:v1:'||p_run_id::text,0)) THEN
    RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,NULL::text; RETURN;
  END IF;
  BEGIN
    SELECT delegated.outcome,delegated.erasure_id INTO v_outcome,v_erasure_id
    FROM core.prepare_private_run_erasure(p_run_id,p_user_id,p_owner_ref,p_session_id,p_grant_token_hash) AS delegated;
    IF v_outcome='PREPARED' THEN
      -- Read again under 0123's locks (the account's and the supersession guard's), as 0123 itself reads it.
      v_chain := core.private_erasure_run_chain(p_run_id);
      IF NOT EXISTS (SELECT 1 FROM unnest(v_chain) AS chain(run_id) WHERE identity.run_is_dig(chain.run_id)) THEN
      -- The digs' own part: contention goes on to CONTENDED below; anything else (too many digs, a dig without its attestation secret,
      -- a broken re-admission chain) is named, and the whole prepare is undone below as DIGS_UNRESOLVED.
      BEGIN
        -- The grant that prepare consumed and the instant it marked the debate's runs, read from the binding it just wrote.
        SELECT binding.grant_id,binding.created_at INTO v_grant_id,v_marked_at
        FROM identity.private_erasure_audit_binding AS binding
        WHERE binding.request_ref=v_erasure_id AND binding.user_id=p_user_id AND binding.session_id=p_session_id
          AND binding.consumed_at IS NULL
          AND binding.run_id=ANY(v_chain);
        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_ERASURE_DIGS_BINDING_UNRESOLVED';
        END IF;
        SELECT account.audit_token INTO v_audit_token FROM identity."user" AS account WHERE account.user_id=p_user_id;
        v_digs := erasure_digs.private_erasure_dig_runs(v_chain,p_owner_ref);
        v_digs := erasure_digs.private_erasure_lock_digs(v_chain,v_digs,p_owner_ref);
        FOREACH v_dig IN ARRAY v_digs LOOP
          SELECT COALESCE(array_agg(snapshot.publication_ref ORDER BY snapshot.publication_ref),ARRAY[]::uuid[])
          INTO v_cleanup_publication_refs
          FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id=v_dig;
          v_attempt := 0;
          LOOP
            v_attempt := v_attempt+1;
            IF v_attempt>8 THEN
              RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_ERASURE_DIG_REFS_EXHAUSTED';
            END IF;
            v_request_ref := gen_random_uuid();
            v_audit_id := gen_random_uuid();
            v_audit_actor_ref := gen_random_uuid();
            v_audit_target_ref := gen_random_uuid();
            CONTINUE WHEN (SELECT count(DISTINCT value) FROM unnest(ARRAY[
              v_request_ref,v_audit_id,v_audit_actor_ref,v_audit_target_ref
            ]) AS value)<>4 OR ARRAY[
              v_request_ref,v_audit_id,v_audit_actor_ref,v_audit_target_ref
            ] && (ARRAY[
              p_run_id,p_user_id,p_owner_ref,p_session_id,v_grant_id,v_audit_token
            ]||v_chain||v_digs);
            BEGIN
              INSERT INTO core.publication_ref_tombstone(ref,ref_kind,created_at) VALUES
                (v_request_ref,'private_erasure_request',v_marked_at),
                (v_audit_id,'private_erasure_audit_id',v_marked_at),
                (v_audit_actor_ref,'private_erasure_audit_actor',v_marked_at),
                (v_audit_target_ref,'private_erasure_audit_target',v_marked_at);
              INSERT INTO identity.private_erasure_audit_binding(
                request_ref,user_id,session_id,run_id,grant_id,audit_id,
                audit_actor_ref,audit_target_ref,created_at
              ) VALUES (
                v_request_ref,p_user_id,p_session_id,v_dig,v_grant_id,v_audit_id,
                v_audit_actor_ref,v_audit_target_ref,v_marked_at
              );
              INSERT INTO serve.private_run_key_cleanup_intent(
                request_ref,user_id,run_id,requested_at,cleanup_publication_refs
              ) VALUES (v_request_ref,p_user_id,v_dig,v_marked_at,v_cleanup_publication_refs);
              DELETE FROM core.run_content_attestation_secret WHERE run_id=v_dig;
              IF NOT FOUND THEN
                RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED';
              END IF;
              EXIT;
            EXCEPTION WHEN unique_violation THEN
              NULL;
            END;
          END LOOP;
        END LOOP;
      EXCEPTION
        WHEN lock_not_available THEN RAISE;
        -- A deadlock or a serialization failure is a clash with other work too: it ends as contended, as a lock clash does.
        WHEN deadlock_detected OR serialization_failure THEN
          RAISE EXCEPTION USING ERRCODE='lock_not_available', MESSAGE='PRIVATE_ERASURE_DIG_CLASH';
        WHEN OTHERS THEN
          v_failure := CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,63}$' THEN SQLERRM ELSE SQLSTATE END;
      END;
      IF v_failure IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE='DG247', MESSAGE=v_failure;
      END IF;
      END IF;
    END IF;
  EXCEPTION
    WHEN lock_not_available THEN
      RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,NULL::text; RETURN;
    WHEN SQLSTATE 'DG247' THEN
      RETURN QUERY SELECT 'DIGS_UNRESOLVED'::text,NULL::uuid,SQLERRM; RETURN;
  END;
  RETURN QUERY SELECT v_outcome,v_erasure_id,NULL::text;
END;
$$;

-- 4. Resuming the person's Delete ------------------------------------------------------------------------------------------------
-- 0123's resume first, unchanged: while a run of the debate's chain is pending it names that one. When it answers NOT_FOUND, the
-- digs: the oldest pending binding of this same grant whose run is outside the chain and that was marked at the very instant a run
-- of the chain was marked under this grant (a sibling binding, consumed or not, with the same created_at). Every check 0123's resume
-- makes is made again, in its order, the opaque preauthorization first (nothing locked before it answers), then the security subject,
-- the dig's run row (NOWAIT), the account, the session, the consumed grant bound to a run of the debate, the owner of the run named
-- and of the dig, the binding and the intent.
CREATE OR REPLACE FUNCTION erasure_digs.resume_private_run_erasure_with_digs(
  p_run_id uuid,
  p_user_id uuid,
  p_owner_ref uuid,
  p_session_id uuid,
  p_grant_token_hash text
)
RETURNS TABLE(outcome text, erasure_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_outcome text;
  v_erasure_id uuid;
  v_chain uuid[];
  v_account record;
  v_grant_id uuid;
  v_first_owner uuid;
  v_latest_owner uuid;
  v_run_id uuid;
  v_request_ref uuid;
BEGIN
  SELECT delegated.outcome,delegated.erasure_id INTO v_outcome,v_erasure_id
  FROM core.resume_private_run_erasure(p_run_id,p_user_id,p_owner_ref,p_session_id,p_grant_token_hash) AS delegated;
  IF v_outcome IS DISTINCT FROM 'NOT_FOUND' THEN
    RETURN QUERY SELECT v_outcome,v_erasure_id; RETURN;
  END IF;
  BEGIN
  v_chain := core.private_erasure_run_chain(p_run_id);
  IF NOT EXISTS (
    SELECT 1
    FROM identity."user" AS account
    JOIN identity.session AS session
      ON session.user_id=account.user_id
     AND session.session_id=p_session_id
    JOIN identity.step_up_grant AS step_grant
      ON step_grant.user_id=account.user_id
     AND step_grant.session_id=session.session_id
    JOIN identity.private_erasure_audit_binding AS binding
      ON binding.user_id=account.user_id
     AND binding.session_id=session.session_id
     AND binding.grant_id=step_grant.step_up_grant_id
     AND binding.run_id<>ALL(v_chain)
     AND binding.consumed_at IS NULL
    JOIN serve.private_run_key_cleanup_intent AS intent
      ON intent.request_ref=binding.request_ref
     AND intent.run_id=binding.run_id
     AND intent.user_id=binding.user_id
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
      AND step_grant.consumed_at IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM identity.private_erasure_audit_binding AS sibling
        WHERE sibling.grant_id=binding.grant_id AND sibling.run_id=ANY(v_chain) AND sibling.created_at=binding.created_at
      )
      AND p_owner_ref=(
        SELECT ownership.owner_ref FROM core.run_ownership_event AS ownership
        WHERE ownership.run_id=p_run_id ORDER BY ownership.at_seq ASC LIMIT 1
      )
      AND p_owner_ref=(
        SELECT ownership.owner_ref FROM core.run_ownership_event AS ownership
        WHERE ownership.run_id=p_run_id ORDER BY ownership.at_seq DESC LIMIT 1
      )
  ) THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN;
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('identity:security-subject:'||p_user_id::text,0)) THEN
    RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid; RETURN;
  END IF;
  SELECT binding.run_id INTO v_run_id
  FROM identity.private_erasure_audit_binding AS binding
  JOIN identity.step_up_grant AS step_grant ON step_grant.step_up_grant_id=binding.grant_id
  JOIN serve.private_run_key_cleanup_intent AS intent
    ON intent.request_ref=binding.request_ref AND intent.run_id=binding.run_id AND intent.user_id=binding.user_id
  WHERE binding.user_id=p_user_id AND binding.session_id=p_session_id
    AND binding.run_id<>ALL(v_chain) AND binding.consumed_at IS NULL
    AND step_grant.token_hash=p_grant_token_hash AND step_grant.session_id=p_session_id
    AND step_grant.user_id=p_user_id AND step_grant.action='DELETE_PRIVATE_DEBATE'
    AND step_grant.target_run_id=ANY(v_chain) AND step_grant.target_account_id IS NULL
    AND step_grant.consumed_at IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM identity.private_erasure_audit_binding AS sibling
      WHERE sibling.grant_id=binding.grant_id AND sibling.run_id=ANY(v_chain) AND sibling.created_at=binding.created_at
    )
  ORDER BY binding.created_at,binding.request_ref
  LIMIT 1;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN; END IF;
  PERFORM 1 FROM core.run AS run
  WHERE run.run_id=v_run_id
  FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('identity:account:'||p_user_id::text,0));
  SELECT * INTO v_account FROM identity.lock_account_t9_internal(p_user_id,true);
  IF v_account.owner_ref IS DISTINCT FROM p_owner_ref THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN;
  END IF;
  PERFORM 1 FROM identity.session AS session
  WHERE session.session_id=p_session_id AND session.user_id=p_user_id
    AND session.revoked_at IS NULL AND session.idle_expires_at>v_now
    AND LEAST(session.absolute_expires_at,session.created_at+interval '720 hours')>GREATEST(v_now,clock_timestamp())
  FOR KEY SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN; END IF;
  SELECT step_grant.step_up_grant_id INTO v_grant_id
  FROM identity.step_up_grant AS step_grant
  WHERE step_grant.token_hash=p_grant_token_hash
    AND step_grant.session_id=p_session_id
    AND step_grant.user_id=p_user_id
    AND step_grant.action='DELETE_PRIVATE_DEBATE'
    AND step_grant.target_run_id=ANY(v_chain)
    AND step_grant.target_account_id IS NULL
    AND step_grant.consumed_at IS NOT NULL
  FOR KEY SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN; END IF;
  -- The run named and the dig resumed are both the person's, first and last.
  SELECT event.owner_ref INTO v_first_owner FROM core.run_ownership_event AS event
  WHERE event.run_id=p_run_id ORDER BY event.at_seq ASC LIMIT 1;
  SELECT event.owner_ref INTO v_latest_owner FROM core.run_ownership_event AS event
  WHERE event.run_id=p_run_id ORDER BY event.at_seq DESC LIMIT 1;
  IF v_first_owner IS DISTINCT FROM p_owner_ref OR v_latest_owner IS DISTINCT FROM p_owner_ref THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN;
  END IF;
  SELECT event.owner_ref INTO v_first_owner FROM core.run_ownership_event AS event
  WHERE event.run_id=v_run_id ORDER BY event.at_seq ASC LIMIT 1;
  SELECT event.owner_ref INTO v_latest_owner FROM core.run_ownership_event AS event
  WHERE event.run_id=v_run_id ORDER BY event.at_seq DESC LIMIT 1;
  IF v_first_owner IS DISTINCT FROM p_owner_ref OR v_latest_owner IS DISTINCT FROM p_owner_ref THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN;
  END IF;
  SELECT binding.request_ref INTO v_request_ref
  FROM identity.private_erasure_audit_binding AS binding
  WHERE binding.run_id=v_run_id AND binding.user_id=p_user_id
    AND binding.session_id=p_session_id AND binding.grant_id=v_grant_id
    AND binding.consumed_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN; END IF;
  PERFORM 1 FROM serve.private_run_key_cleanup_intent AS intent
  WHERE intent.request_ref=v_request_ref AND intent.run_id=v_run_id
    AND intent.user_id=p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'NOT_FOUND'::text,NULL::uuid; RETURN; END IF;
  RETURN QUERY SELECT 'PREPARED'::text,v_request_ref;
  EXCEPTION WHEN lock_not_available THEN
    RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid;
  END;
END;
$$;

-- 5. Finishing one marked run ----------------------------------------------------------------------------------------------------
-- A run of the debate's own chain (the grant's run is in its chain), and anything this function cannot name as a dig, goes to
-- 0123's finalize unchanged, which answers as before. A dig: 0123's finalize body (0123:1781-1879) with every check and write in its
-- order, but its one grant check: the grant this binding names is the person's DELETE_PRIVATE_DEBATE grant on this session,
-- consumed, bound to a run of a debate whose own run was marked under it at the very instant this dig was (a sibling binding with
-- the same created_at whose run is in the grant's run's chain). The audit row is 0123's, `debate.private.erased`, so the person's
-- deletion of a dig and of the debate read alike in the audit trail.
CREATE OR REPLACE FUNCTION erasure_digs.finalize_private_run_erasure_with_digs(
  p_erasure_id uuid,
  p_key_cleanup_completed_at timestamptz,
  p_occurred_at timestamptz,
  p_destroyed_key_count integer,
  p_already_absent_key_count integer
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_run_id uuid;
  v_requested_at timestamptz;
  v_owner_ref uuid;
  v_user_id uuid;
  v_audit_id uuid;
  v_audit_actor_ref uuid;
  v_audit_target_ref uuid;
  v_session_id uuid;
  v_grant_id uuid;
  v_marked_at timestamptz;
  v_grant_run_id uuid;
  v_account record;
  v_prepared_cleanup_publication_refs uuid[];
  v_actual_cleanup_publication_refs uuid[];
  v_debate uuid[];
BEGIN
  SELECT intent.run_id,intent.requested_at,first_owner.owner_ref,intent.user_id,
    binding.audit_id,binding.audit_actor_ref,binding.audit_target_ref,
    binding.session_id,binding.grant_id,intent.cleanup_publication_refs,binding.created_at
  INTO v_run_id,v_requested_at,v_owner_ref,v_user_id,
    v_audit_id,v_audit_actor_ref,v_audit_target_ref,
    v_session_id,v_grant_id,v_prepared_cleanup_publication_refs,v_marked_at
  FROM serve.private_run_key_cleanup_intent AS intent
  JOIN LATERAL (
    SELECT event.owner_ref FROM core.run_ownership_event AS event
    WHERE event.run_id=intent.run_id ORDER BY event.at_seq ASC LIMIT 1
  ) AS first_owner ON true
  JOIN identity.private_erasure_audit_binding AS binding
    ON binding.request_ref=intent.request_ref AND binding.run_id=intent.run_id
      AND binding.user_id=intent.user_id AND binding.consumed_at IS NULL
  WHERE intent.request_ref=p_erasure_id;
  IF FOUND THEN
    SELECT step_grant.target_run_id INTO v_grant_run_id
    FROM identity.step_up_grant AS step_grant WHERE step_grant.step_up_grant_id=v_grant_id;
  END IF;
  IF v_run_id IS NULL OR v_grant_run_id IS NULL OR v_grant_run_id=ANY(core.private_erasure_run_chain(v_run_id)) THEN
    RETURN core.finalize_private_run_erasure(p_erasure_id,p_key_cleanup_completed_at,p_occurred_at,
      p_destroyed_key_count,p_already_absent_key_count);
  END IF;
  IF p_key_cleanup_completed_at IS NULL OR p_key_cleanup_completed_at<v_requested_at
    OR p_occurred_at<p_key_cleanup_completed_at
    OR p_occurred_at>clock_timestamp()+interval '5 minutes'
    OR p_destroyed_key_count NOT IN (0,1)
    OR p_already_absent_key_count NOT IN (0,1)
    OR p_destroyed_key_count+p_already_absent_key_count<>1 THEN
    RETURN 'INVALID_EVIDENCE';
  END IF;
  -- The debate the grant was given for: its run's re-admission chain.
  v_debate := core.private_erasure_run_chain(v_grant_run_id);
  BEGIN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('identity:security-subject:'||v_user_id::text,0)) THEN RETURN 'CONTENDED'; END IF;
    PERFORM 1 FROM core.run AS run WHERE run.run_id=v_run_id FOR UPDATE NOWAIT;
    IF NOT pg_try_advisory_xact_lock(
      hashtextextended('identity:account:'||v_user_id::text,0)
    ) THEN RETURN 'CONTENDED'; END IF;
    SELECT * INTO v_account FROM identity.lock_account_t9_internal(v_user_id,true);
    IF v_account.owner_ref IS DISTINCT FROM v_owner_ref THEN RETURN 'NOT_FOUND'; END IF;
    PERFORM 1 FROM identity.session AS session
    WHERE session.session_id=v_session_id AND session.user_id=v_user_id
    FOR KEY SHARE NOWAIT;
    IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
    PERFORM 1 FROM identity.step_up_grant AS step_grant
    WHERE step_grant.step_up_grant_id=v_grant_id
      AND step_grant.user_id=v_user_id
      AND step_grant.session_id=v_session_id
      AND step_grant.action='DELETE_PRIVATE_DEBATE'
      AND step_grant.target_run_id=ANY(v_debate)
      AND step_grant.target_account_id IS NULL
      AND step_grant.consumed_at IS NOT NULL
    FOR KEY SHARE NOWAIT;
    IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM identity.private_erasure_audit_binding AS sibling
      WHERE sibling.grant_id=v_grant_id AND sibling.user_id=v_user_id AND sibling.session_id=v_session_id
        AND sibling.run_id=ANY(v_debate) AND sibling.created_at=v_marked_at
    ) THEN RETURN 'NOT_FOUND'; END IF;
    PERFORM 1 FROM identity.private_erasure_audit_binding AS binding
    WHERE binding.request_ref=p_erasure_id AND binding.user_id=v_user_id
      AND binding.run_id=v_run_id AND binding.session_id=v_session_id
      AND binding.grant_id=v_grant_id AND binding.audit_id=v_audit_id
      AND binding.audit_actor_ref=v_audit_actor_ref
      AND binding.audit_target_ref=v_audit_target_ref
      AND binding.consumed_at IS NULL
    FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
    PERFORM 1 FROM serve.private_run_key_cleanup_intent AS intent
    WHERE intent.request_ref=p_erasure_id AND intent.run_id=v_run_id
      AND intent.user_id=v_user_id
      AND intent.requested_at=v_requested_at
      AND intent.cleanup_publication_refs=v_prepared_cleanup_publication_refs
    FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
    SELECT COALESCE(array_agg(snapshot.publication_ref ORDER BY snapshot.publication_ref),
      ARRAY[]::uuid[])
    INTO v_actual_cleanup_publication_refs
    FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id=v_run_id;
    IF v_actual_cleanup_publication_refs IS DISTINCT FROM v_prepared_cleanup_publication_refs THEN
      RETURN 'INVALID_EVIDENCE';
    END IF;
    IF EXISTS (
      SELECT 1 FROM unnest(v_actual_cleanup_publication_refs) AS candidate(publication_ref)
      LEFT JOIN serve.publication_key_cleanup_intent AS cleanup
        ON cleanup.publication_ref=candidate.publication_ref
          AND cleanup.completed_at IS NOT NULL
      WHERE cleanup.publication_ref IS NULL
    ) THEN
      RETURN 'CONTENDED';
    END IF;
    PERFORM identity.append_audit_event_internal(
      v_audit_id,v_audit_actor_ref::text,'debate.private.erased',
      'debate.private_erasure',v_audit_target_ref::text,p_occurred_at,
      '{"schema":"s10-private-erasure-v1"}'::jsonb,'ALLOW',true,
      CASE WHEN p_destroyed_key_count=1 THEN 'RUN_KEY_DURABLY_DESTROYED'
        ELSE 'RUN_KEY_DURABLY_CONFIRMED_ABSENT' END
    );
    INSERT INTO serve.private_run_erasure_tombstone(
      run_id,completed_at,destroyed_key_count,already_absent_key_count
    ) VALUES (
      v_run_id,p_key_cleanup_completed_at,p_destroyed_key_count,p_already_absent_key_count
    );
    DELETE FROM serve.private_run_key_cleanup_intent WHERE request_ref=p_erasure_id;
    UPDATE identity.private_erasure_audit_binding
    SET consumed_at=p_key_cleanup_completed_at
    WHERE request_ref=p_erasure_id AND consumed_at IS NULL;
    RETURN 'COMMITTED';
  EXCEPTION WHEN lock_not_available THEN RETURN 'CONTENDED';
  END;
END;
$$;

-- 6. The end-of-debate check's deletion ------------------------------------------------------------------------------------------
-- 0126's prepare (0126:387-527), request by request, every check and write in its order, with one addition: once a request's run is
-- marked, and only when that run was never public (no PUBLISHED visibility event, no publication copy) and is no dig, its digs are
-- found, locked and marked in the same request's subtransaction, each with its own 0126 binding (the run's first owner, as the
-- debate's), its own four refs and its own cleanup intent, its attestation secret deleted. 0126's finalize then finishes each one
-- unchanged (`debate.system.erased`). A dig that cannot be locked at once rolls the whole request back: it answers CONTENDED and
-- keeps its request for the next pass, as 0126's own contention does. Any other failure of the digs' part rolls that request back
-- too and answers DIGS_UNRESOLVED with a code naming it; the other requests of the batch go on. A debate that was public is taken down first (0190) and then
-- erased here as 0126 always did, its digs left as they are: that is a separate decision.
CREATE OR REPLACE FUNCTION erasure_digs.prepare_synthesis_check_erasures_with_digs(p_limit integer)
RETURNS TABLE(outcome text, erasure_id uuid, run_id uuid, failure_code text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_request record;
  v_now timestamptz;
  v_content_encryption_version integer;
  v_first_owner uuid;
  v_latest_owner uuid;
  v_user_id uuid;
  v_audit_token uuid;
  v_latest_visibility text;
  v_cleanup_publication_refs uuid[];
  v_request_ref uuid;
  v_audit_id uuid;
  v_audit_actor_ref uuid;
  v_audit_target_ref uuid;
  v_attempt integer;
  v_root_ref uuid;
  v_digs uuid[];
  v_dig uuid;
  v_failure text;
BEGIN
  FOR v_request IN
    SELECT removal.request_id,removal.run_id
    FROM serve.synthesis_check_removal_request AS removal
    ORDER BY removal.requested_at,removal.request_id
    LIMIT LEAST(GREATEST(COALESCE(p_limit,0),0),100)
    FOR UPDATE SKIP LOCKED
  LOOP
    v_now := clock_timestamp();
    BEGIN
      -- Match the run-content lease held by every writer before deleting its attestation secret.
      PERFORM pg_advisory_xact_lock(hashtextextended(
        'debateai:run-content-lease:v1:'||v_request.run_id::text,0));
      SELECT run.content_encryption_version INTO v_content_encryption_version
      FROM core.run AS run WHERE run.run_id=v_request.run_id FOR UPDATE NOWAIT;
      IF NOT FOUND THEN
        DELETE FROM serve.synthesis_check_removal_request AS removal WHERE removal.request_id=v_request.request_id;
        RETURN QUERY SELECT 'ACCOUNT_CLOSED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;
      SELECT event.owner_ref INTO v_first_owner FROM core.run_ownership_event AS event
      WHERE event.run_id=v_request.run_id ORDER BY event.at_seq ASC LIMIT 1;
      SELECT event.owner_ref INTO v_latest_owner FROM core.run_ownership_event AS event
      WHERE event.run_id=v_request.run_id ORDER BY event.at_seq DESC LIMIT 1;
      IF v_first_owner IS DISTINCT FROM v_latest_owner THEN
        RETURN QUERY SELECT 'OWNERSHIP_MOVED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;
      SELECT account.user_id,account.audit_token INTO v_user_id,v_audit_token FROM identity."user" AS account
      WHERE account.owner_ref=v_first_owner AND account.state='active' FOR KEY SHARE NOWAIT;
      IF NOT FOUND THEN
        DELETE FROM serve.synthesis_check_removal_request AS removal WHERE removal.request_id=v_request.request_id;
        RETURN QUERY SELECT 'ACCOUNT_CLOSED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;
      IF EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS intent WHERE intent.run_id=v_request.run_id)
        OR EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id=v_request.run_id) THEN
        DELETE FROM serve.synthesis_check_removal_request AS removal WHERE removal.request_id=v_request.request_id;
        RETURN QUERY SELECT 'ERASED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;
      IF v_content_encryption_version IS DISTINCT FROM 1 THEN
        RETURN QUERY SELECT 'LEGACY_PLAINTEXT_RETAINED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;
      SELECT event.state INTO v_latest_visibility FROM core.run_visibility_event AS event
      WHERE event.run_id=v_request.run_id ORDER BY event.at_seq DESC LIMIT 1;
      IF v_latest_visibility='PUBLISHED' THEN
        RETURN QUERY SELECT 'PUBLISHED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;
      IF EXISTS (SELECT 1 FROM serve.publication_key_provision_intent AS provision WHERE provision.run_id=v_request.run_id) THEN
        RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;
      SELECT COALESCE(array_agg(snapshot.publication_ref ORDER BY snapshot.publication_ref),ARRAY[]::uuid[])
      INTO v_cleanup_publication_refs FROM serve.publication_snapshot AS snapshot
      WHERE snapshot.run_id=v_request.run_id;
      IF EXISTS (
        SELECT 1 FROM unnest(v_cleanup_publication_refs) AS candidate(publication_ref)
        LEFT JOIN serve.publication_key_cleanup_intent AS cleanup
          ON cleanup.publication_ref=candidate.publication_ref AND cleanup.completed_at IS NOT NULL
        WHERE cleanup.publication_ref IS NULL
      ) THEN
        RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;

      v_root_ref := NULL;
      v_attempt := 0;
      LOOP
        v_attempt := v_attempt+1;
        v_request_ref := gen_random_uuid();
        v_audit_id := gen_random_uuid();
        v_audit_actor_ref := gen_random_uuid();
        v_audit_target_ref := gen_random_uuid();
        CONTINUE WHEN (SELECT count(DISTINCT value) FROM unnest(ARRAY[
          v_request_ref,v_audit_id,v_audit_actor_ref,v_audit_target_ref
        ]) AS value)<>4 OR v_request_ref=ANY(ARRAY[
          v_request.run_id,v_user_id,v_first_owner,v_request.request_id,v_audit_token
        ]) OR v_audit_id=ANY(ARRAY[
          v_request.run_id,v_user_id,v_first_owner,v_request.request_id,v_audit_token
        ]) OR v_audit_actor_ref=ANY(ARRAY[
          v_request.run_id,v_user_id,v_first_owner,v_request.request_id,v_audit_token
        ]) OR v_audit_target_ref=ANY(ARRAY[
          v_request.run_id,v_user_id,v_first_owner,v_request.request_id,v_audit_token
        ]);
        BEGIN
          INSERT INTO core.publication_ref_tombstone(ref,ref_kind,created_at) VALUES
            (v_request_ref,'synthesis_check_erasure_request',v_now),
            (v_audit_id,'synthesis_check_erasure_audit_id',v_now),
            (v_audit_actor_ref,'synthesis_check_erasure_audit_actor',v_now),
            (v_audit_target_ref,'synthesis_check_erasure_audit_target',v_now);
          INSERT INTO identity.synthesis_check_erasure_binding(
            request_ref,run_id,owner_ref,audit_id,audit_actor_ref,audit_target_ref,created_at
          ) VALUES (
            v_request_ref,v_request.run_id,v_first_owner,v_audit_id,
            v_audit_actor_ref,v_audit_target_ref,v_now
          );
          INSERT INTO serve.private_run_key_cleanup_intent(
            request_ref,user_id,run_id,requested_at,cleanup_publication_refs
          ) VALUES (
            v_request_ref,v_user_id,v_request.run_id,v_now,v_cleanup_publication_refs
          );
          DELETE FROM core.run_content_attestation_secret AS secret WHERE secret.run_id=v_request.run_id;
          IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED';
          END IF;
          DELETE FROM serve.synthesis_check_removal_request AS removal WHERE removal.request_id=v_request.request_id;
          v_root_ref := v_request_ref;
          EXIT;
        EXCEPTION WHEN unique_violation THEN
          IF v_attempt>=8 THEN
            EXIT;
          END IF;
        END;
      END LOOP;
      IF v_root_ref IS NULL THEN
        RETURN QUERY SELECT 'INVALID_EVIDENCE'::text,NULL::uuid,v_request.run_id,NULL::text;
        CONTINUE;
      END IF;

      -- Its digs, only for a debate that was never public and is no dig.
      IF NOT EXISTS (SELECT 1 FROM core.run_visibility_event AS event
          WHERE event.run_id=v_request.run_id AND event.state='PUBLISHED')
        AND cardinality(v_cleanup_publication_refs)=0
        AND NOT identity.run_is_dig(v_request.run_id) THEN
      v_failure := NULL;
      BEGIN
        v_digs := erasure_digs.private_erasure_dig_runs(ARRAY[v_request.run_id],v_first_owner);
        v_digs := erasure_digs.private_erasure_lock_digs(ARRAY[v_request.run_id],v_digs,v_first_owner);
        FOREACH v_dig IN ARRAY v_digs LOOP
          SELECT COALESCE(array_agg(snapshot.publication_ref ORDER BY snapshot.publication_ref),ARRAY[]::uuid[])
          INTO v_cleanup_publication_refs FROM serve.publication_snapshot AS snapshot WHERE snapshot.run_id=v_dig;
          v_attempt := 0;
          LOOP
            v_attempt := v_attempt+1;
            IF v_attempt>8 THEN
              RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='SYNTHESIS_CHECK_ERASURE_DIG_REFS_EXHAUSTED';
            END IF;
            v_request_ref := gen_random_uuid();
            v_audit_id := gen_random_uuid();
            v_audit_actor_ref := gen_random_uuid();
            v_audit_target_ref := gen_random_uuid();
            CONTINUE WHEN (SELECT count(DISTINCT value) FROM unnest(ARRAY[
              v_request_ref,v_audit_id,v_audit_actor_ref,v_audit_target_ref
            ]) AS value)<>4 OR ARRAY[
              v_request_ref,v_audit_id,v_audit_actor_ref,v_audit_target_ref
            ] && (ARRAY[
              v_request.run_id,v_user_id,v_first_owner,v_request.request_id,v_audit_token,v_root_ref
            ]||v_digs);
            BEGIN
              INSERT INTO core.publication_ref_tombstone(ref,ref_kind,created_at) VALUES
                (v_request_ref,'synthesis_check_erasure_request',v_now),
                (v_audit_id,'synthesis_check_erasure_audit_id',v_now),
                (v_audit_actor_ref,'synthesis_check_erasure_audit_actor',v_now),
                (v_audit_target_ref,'synthesis_check_erasure_audit_target',v_now);
              INSERT INTO identity.synthesis_check_erasure_binding(
                request_ref,run_id,owner_ref,audit_id,audit_actor_ref,audit_target_ref,created_at
              ) VALUES (
                v_request_ref,v_dig,v_first_owner,v_audit_id,
                v_audit_actor_ref,v_audit_target_ref,v_now
              );
              INSERT INTO serve.private_run_key_cleanup_intent(
                request_ref,user_id,run_id,requested_at,cleanup_publication_refs
              ) VALUES (
                v_request_ref,v_user_id,v_dig,v_now,v_cleanup_publication_refs
              );
              DELETE FROM core.run_content_attestation_secret AS secret WHERE secret.run_id=v_dig;
              IF NOT FOUND THEN
                RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED';
              END IF;
              EXIT;
            EXCEPTION WHEN unique_violation THEN
              NULL;
            END;
          END LOOP;
        END LOOP;
      EXCEPTION
        WHEN lock_not_available THEN RAISE;
        -- A deadlock or a serialization failure is a clash with other work too: it ends as contended, as a lock clash does.
        WHEN deadlock_detected OR serialization_failure THEN
          RAISE EXCEPTION USING ERRCODE='lock_not_available', MESSAGE='PRIVATE_ERASURE_DIG_CLASH';
        WHEN OTHERS THEN
          v_failure := CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,63}$' THEN SQLERRM ELSE SQLSTATE END;
      END;
      IF v_failure IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE='DG247', MESSAGE=v_failure;
      END IF;
      END IF;
      RETURN QUERY SELECT 'PREPARED'::text,v_root_ref,v_request.run_id,NULL::text;
    EXCEPTION
      WHEN lock_not_available THEN
        RETURN QUERY SELECT 'CONTENDED'::text,NULL::uuid,v_request.run_id,NULL::text;
      -- The digs' part failed for another reason: this request is undone and kept for the next pass, named so a person reading the
      -- log can act, and the batch goes on with the other requests.
      WHEN SQLSTATE 'DG247' THEN
        RETURN QUERY SELECT 'DIGS_UNRESOLVED'::text,NULL::uuid,v_request.run_id,SQLERRM;
    END;
  END LOOP;
END;
$$;

-- 7. Grants ----------------------------------------------------------------------------------------------------------------------
-- The two helpers are no login's: only the four definers call them, as their owner. The four entry points are the erasure login's,
-- as 0178's entry point is; the schema's USAGE is granted above.
REVOKE ALL ON FUNCTION erasure_digs.private_erasure_dig_runs(uuid[],uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION erasure_digs.resume_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION erasure_digs.finalize_private_run_erasure_with_digs(uuid,timestamptz,timestamptz,integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION erasure_digs.prepare_synthesis_check_erasures_with_digs(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text) TO debateai_erasure_runtime;
GRANT EXECUTE ON FUNCTION erasure_digs.resume_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text) TO debateai_erasure_runtime;
GRANT EXECUTE ON FUNCTION erasure_digs.finalize_private_run_erasure_with_digs(uuid,timestamptz,timestamptz,integer,integer) TO debateai_erasure_runtime;
GRANT EXECUTE ON FUNCTION erasure_digs.prepare_synthesis_check_erasures_with_digs(integer) TO debateai_erasure_runtime;

-- 8. What this step promises, checked when it applies -------------------------------------------------------------------------------
-- The six functions and their schema share one owner, the migration executor (0178's erasure_reconcile's owner), which also owns what
-- they delegate to and the helpers
-- they ask (0123's prepare, resume, finalize and chain reader, 0126's prepare, 0171's run_is_dig), so the definers may call them; each
-- is a definer with the pinned path; the helpers are no role's; the four entry points are the erasure login's and no other role's of
-- the erasure witness's forbidden list.
DO $delete_takes_the_digs$
DECLARE
  v_owner oid := (SELECT role.oid FROM pg_catalog.pg_roles AS role WHERE role.rolname=current_user);
  v_entries text[] := ARRAY[
    'erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)',
    'erasure_digs.resume_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)',
    'erasure_digs.finalize_private_run_erasure_with_digs(uuid,timestamptz,timestamptz,integer,integer)',
    'erasure_digs.prepare_synthesis_check_erasures_with_digs(integer)'];
  v_helpers text[] := ARRAY[
    'erasure_digs.private_erasure_dig_runs(uuid[],uuid)',
    'erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid)'];
  v_called text[] := ARRAY[
    'core.prepare_private_run_erasure(uuid,uuid,uuid,uuid,text)',
    'core.resume_private_run_erasure(uuid,uuid,uuid,uuid,text)',
    'core.finalize_private_run_erasure(uuid,timestamptz,timestamptz,integer,integer)',
    'core.private_erasure_run_chain(uuid)',
    'identity.run_is_dig(uuid)',
    'identity.lock_account_t9_internal(uuid,boolean)',
    'identity.append_audit_event_internal(uuid,text,text,text,text,timestamptz,jsonb,text,boolean,text)'];
  v_signature text;
  v_role text;
BEGIN
  IF to_regnamespace('erasure_digs') IS NULL
    OR (SELECT namespace.nspowner FROM pg_catalog.pg_namespace AS namespace WHERE namespace.oid=to_regnamespace('erasure_digs'))<>v_owner
    OR NOT has_schema_privilege('debateai_erasure_runtime',to_regnamespace('erasure_digs'),'USAGE')
    OR has_schema_privilege('debateai_runtime',to_regnamespace('erasure_digs'),'USAGE')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS relation WHERE relation.relnamespace=to_regnamespace('erasure_digs'))
  THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DELETE_TAKES_THE_DIGS_0247_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_entries||v_helpers LOOP
    IF to_regprocedure(v_signature) IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc AS procedure
      WHERE procedure.oid=to_regprocedure(v_signature) AND procedure.proowner=v_owner AND procedure.prosecdef
        AND procedure.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
    ) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DELETE_TAKES_THE_DIGS_0247_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public','debateai_runtime','debateai_authorization_runtime','debateai_publication_cleanup',
      'debateai_content_provision','debateai_replay'] LOOP
      IF has_function_privilege(v_role,v_signature,'EXECUTE') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DELETE_TAKES_THE_DIGS_0247_DRIFT';
      END IF;
    END LOOP;
    IF has_function_privilege('debateai_erasure_runtime',v_signature,'EXECUTE') IS DISTINCT FROM (v_signature=ANY(v_entries)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DELETE_TAKES_THE_DIGS_0247_DRIFT';
    END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY v_called LOOP
    IF to_regprocedure(v_signature) IS NULL OR NOT has_function_privilege(v_owner,v_signature,'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DELETE_TAKES_THE_DIGS_0247_DRIFT';
    END IF;
  END LOOP;
END $delete_takes_the_digs$;
