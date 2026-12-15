-- 0272 · Whether a dig could go on a person's private copy, asked without reserving it (migrations/lineage/README.md "A private copy's
-- dig check (0272)").
--
-- Plain words. Before a dig starts, the page asks for its brief: an AI reads the place being dug and says what the dig will try to settle.
-- The brief is never written for a dig Start would refuse. For a dig on a person's private copy of a public debate, Start decides the
-- place once, with 0262's reservation (held_copy.reserve_dig, last restated by 0269): the debate is open, the parent is known (the debate
-- itself, a public dig still on the page, or one of the person's own digs of the copy that no review hid), the level is at most ten, and a
-- place of the public page has not changed on the page after the copy's moment. Some of that the API cannot read, so this step adds the
-- same checks, read only:
--   held_copy.check_dig(uuid,uuid,uuid,uuid,text)   (outcome, dig_level): reserve_dig's answer for the same place, without its locks, its
--                                                    reservation or the tidying of old ones: ALLOWED where reserve_dig would reserve,
--                                                    else NOT_PUBLIC, HIDDEN, PARENT_UNKNOWN, HIDDEN_BY_REVIEW, TOO_DEEP or
--                                                    NEWER_THAN_COPY, as reserve_dig says them. The one answer of reserve_dig it never
--                                                    gives is BUSY (too many reservations of the page waiting): that one counts
--                                                    reservations, which a brief never makes. The API's billing role only, inside the
--                                                    person's own signed-in request; outside one it refuses (42501 REQUEST_OWNER_MISMATCH),
--                                                    as reserve_dig does.
-- Ids, codes and a level only: no text of the copy or of the page is read or returned.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new function in 0256's schema, which the release before never calls. No earlier table, function,
--                   trigger, CHECK or grant changes: reserve_dig, page_state and hidden_digs are read or called, never changed.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no relation is created or granted; the function answers only inside the owner's own
--                   signed-in request, never outside a request.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of a name no earlier migration defines.

-- 1. The check -----------------------------------------------------------------------------------------------------------------------
-- reserve_dig's checks, in its order and with its words, for the same five inputs (no run id: nothing is made for a run). Where reserve_dig
-- would insert its reservation, this answers ALLOWED with the level the dig would have. It takes no lock: an answer can be out of date a
-- moment later, and Start decides again under the locks.
CREATE OR REPLACE FUNCTION held_copy.check_dig(p_owner_ref uuid, p_publication_ref uuid, p_parent_run_id uuid, p_parent_ref uuid, p_position_ref text)
RETURNS TABLE (outcome text, dig_level integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_root uuid;
  v_state text;
  v_copy held_copy.copy%ROWTYPE;
  v_parent held_copy.dig%ROWTYPE;
  v_kind text;
  v_level integer := 1;
  v_step uuid;
  v_hops integer := 0;
  v_seq integer;
  v_reused boolean := false;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_parent_run_id IS NULL
    OR p_position_ref IS NULL OR p_position_ref !~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='HELD_COPY_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  v_state := held_copy.page_state(p_publication_ref);
  IF v_state = 'TAKEN_DOWN' THEN RETURN QUERY SELECT 'NOT_PUBLIC'::text, NULL::integer; RETURN; END IF;
  IF v_state = 'UNDER_REVIEW' THEN RETURN QUERY SELECT 'HIDDEN'::text, NULL::integer; RETURN; END IF;
  v_root := core.run_of_publication(p_publication_ref);
  SELECT * INTO v_copy FROM held_copy.copy AS copy WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref
    AND copy.deleted_at IS NULL;
  -- The parent: the debate, a dig on its page named by its public reference, or a dig of the person's live copy.
  IF p_parent_ref IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM identity.public_update_ref AS reference
        JOIN identity.public_debate_update AS update_row ON update_row.update_id = reference.update_id
        JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = update_row.dig_run_id
      WHERE reference.public_ref = p_parent_ref AND update_row.publication_ref = p_publication_ref AND update_row.kind = 'PATH'
        AND update_row.dig_run_id = p_parent_run_id AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)
        AND NOT identity.public_review_row_off(p_publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq)) THEN
      RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::integer; RETURN;
    END IF;
    v_kind := 'PUBLIC';
    v_step := p_parent_run_id;
    WHILE v_step <> v_root AND v_hops < 12 LOOP
      v_level := v_level + 1;
      v_hops := v_hops + 1;
      SELECT contribution.parent_run_id INTO v_step FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = v_step;
      EXIT WHEN NOT FOUND;
    END LOOP;
  ELSIF p_parent_run_id = v_root THEN
    v_kind := 'PUBLIC';
  ELSE
    SELECT * INTO v_parent FROM held_copy.dig AS dig WHERE dig.dig_run_id = p_parent_run_id AND dig.copy_id = v_copy.copy_id;
    IF v_copy.copy_id IS NULL OR NOT FOUND THEN RETURN QUERY SELECT 'PARENT_UNKNOWN'::text, NULL::integer; RETURN; END IF;
    v_kind := 'HELD';
    v_level := v_parent.dig_level + 1;
    -- A dig of the copy that a review hid (it was made on a part the review removed): nothing could be reserved under it.
    IF v_parent.dig_run_id IN (SELECT hidden.dig_run_id FROM held_copy.hidden_digs(v_copy.copy_id) AS hidden) THEN
      RETURN QUERY SELECT 'HIDDEN_BY_REVIEW'::text, NULL::integer; RETURN;
    END IF;
  END IF;
  IF v_level > 10 THEN RETURN QUERY SELECT 'TOO_DEEP'::text, NULL::integer; RETURN; END IF;
  -- The moment the dig would be decided on: the copy's, or, with no copy yet, the one every reservation of the page still waiting shares;
  -- with neither, the newest page change now, against which nothing on the page is newer.
  IF v_copy.copy_id IS NOT NULL THEN
    v_seq := v_copy.rests_on_seq; v_reused := true;
  ELSE
    SELECT waiting.rests_on_seq INTO v_seq FROM held_copy.reservation AS waiting
    WHERE waiting.owner_ref = p_owner_ref AND waiting.publication_ref = p_publication_ref AND waiting.copy_id IS NULL
      AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour'
    ORDER BY waiting.reserved_at LIMIT 1;
    v_reused := FOUND;
  END IF;
  -- 0256's rule, as reserve_dig applies it against an earlier moment: a public place that changed on the page after it (the dig it names
  -- reached the page later, or a row of the page rewrote this path later).
  IF v_reused AND v_kind = 'PUBLIC' AND EXISTS (SELECT 1 FROM identity.public_debate_update AS update_row
      LEFT JOIN identity.path_update_turn AS turn ON turn.update_id = update_row.update_id
    WHERE update_row.publication_ref = p_publication_ref AND update_row.kind = 'PATH' AND update_row.update_seq > v_seq
      AND ((p_parent_run_id <> v_root AND update_row.dig_run_id = p_parent_run_id)
        OR (turn.parent_run_id = p_parent_run_id AND turn.position_ref = p_position_ref))) THEN
    RETURN QUERY SELECT 'NEWER_THAN_COPY'::text, NULL::integer; RETURN;
  END IF;
  RETURN QUERY SELECT 'ALLOWED'::text, v_level;
END;
$$;

-- 2. One owner, then the grants ------------------------------------------------------------------------------------------------------
-- The function is the owner's of 0256's objects, as reserve_dig is: that owner owns the tables it reads, may call the helpers it calls and
-- may read the public page's rows and references, exactly as reserve_dig needs.
-- n1: reviewed gives only this step's one new held_copy function the owner of 0256's objects; touches no earlier object
DO $private_copy_dig_check_owner$
DECLARE
  v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', 'held_copy.check_dig(uuid,uuid,uuid,uuid,text)', v_owner);
END
$private_copy_dig_check_owner$;

REVOKE ALL ON FUNCTION held_copy.check_dig(uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION held_copy.check_dig(uuid,uuid,uuid,uuid,text) TO debateai_billing_runtime;

-- 3. What this step promises, checked when it applies ----------------------------------------------------------------------------
-- The function shares 0256's owner and reserve_dig's, is a read-only definer with the pinned path, and that owner may call what it calls and
-- read what it reads; the billing role may run it and no other login may.
DO $private_copy_dig_check_contract$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass);
  v_signature text := 'held_copy.check_dig(uuid,uuid,uuid,uuid,text)';
  v_role text;
BEGIN
  IF pg_catalog.to_regprocedure(v_signature) IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature)
      AND procedure.proowner = v_owner AND procedure.prosecdef AND procedure.provolatile = 's'
      AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp'])
    OR (SELECT procedure.proowner FROM pg_catalog.pg_proc AS procedure
      WHERE procedure.oid = pg_catalog.to_regprocedure('held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid)')) IS DISTINCT FROM v_owner
    OR NOT has_function_privilege(v_owner, 'held_copy.page_state(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'held_copy.hidden_digs(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'core.run_of_publication(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'rls.context_owner_ref()', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_dig_out(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_row_off(uuid,uuid,uuid,integer)', 'EXECUTE')
    OR NOT has_any_column_privilege(v_owner, 'identity.public_update_ref', 'SELECT')
    OR NOT has_any_column_privilege(v_owner, 'identity.public_debate_update', 'SELECT')
    OR NOT has_any_column_privilege(v_owner, 'identity.public_contribution', 'SELECT')
    OR NOT has_any_column_privilege(v_owner, 'identity.path_update_turn', 'SELECT')
    OR NOT has_function_privilege('debateai_billing_runtime', v_signature, 'EXECUTE')
    OR NOT has_schema_privilege('debateai_billing_runtime', pg_catalog.to_regnamespace('held_copy'), 'USAGE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_DIG_CHECK_0272_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay',
    'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
    IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_DIG_CHECK_0272_DRIFT'; END IF;
  END LOOP;
END
$private_copy_dig_check_contract$;
