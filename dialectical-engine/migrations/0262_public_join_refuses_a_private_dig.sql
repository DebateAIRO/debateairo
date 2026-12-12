-- 0262 · The public tree's join refuses a dig of a private copy (migrations/lineage/README.md "The public join refuses a private dig
-- (0262)").
--
-- Plain words. A dig a person keeps on their private copy of a public debate must never also join that debate's public tree. 0256's
-- join to the copy refuses a run already in the public tree, but the other way round was only the API's rule: 0147's
-- identity.join_public_tree, as 0150 left it, did not look at the copies. From this step it does, under the same public tree lock both
-- joins take: a run that is a dig of a copy, a dig kept as a stray of a page, or a run a reservation on a copy names (0261), is refused (CONFLICT,
-- the answer the join already gives for a run that is a dig elsewhere), and nothing is written.
--
--   identity.join_public_tree(uuid,uuid,uuid,uuid,text)   0150's, word for word, with one more refusal beside its CONFLICT for a run
--                                                          that is the debate itself or in an investigation. Same owner, definer flag,
--                                                          path and grants (CREATE OR REPLACE keeps them); checked below.
--
-- No question, answer or path text is read or written: ids only.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates one function of 0147's public tree in place (0150's identity.join_public_tree), whose body 0147's and
--                   0149's postconditions digest, so both are declared as amended. The release before keeps working on it: its API calls
--                   the join with the same arguments and reads the same answers, and it never joins a dig of a copy (it refuses one first).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0147: no relation is created or granted.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION.

CREATE OR REPLACE FUNCTION identity.join_public_tree(p_owner_ref uuid, p_publication_ref uuid, p_parent_run_id uuid, p_child_run_id uuid,
  p_position_ref text)
RETURNS TABLE (outcome text, dig_level integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
#variable_conflict use_column
DECLARE
  v_root uuid;
  v_row identity.public_contribution%ROWTYPE;
  v_level integer := 1;
  v_step uuid;
  v_hops integer := 0;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_parent_run_id IS NULL OR p_child_run_id IS NULL OR p_parent_run_id = p_child_run_id
    OR p_position_ref IS NULL OR p_position_ref !~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_TREE_JOIN_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_child_run_id) THEN
    RETURN QUERY SELECT 'NOT_OWNED'::text, NULL::integer; RETURN;
  END IF;
  v_root := core.run_of_publication(p_publication_ref);
  IF v_root IS NULL OR NOT core.run_is_published(v_root, p_publication_ref) THEN
    RETURN QUERY SELECT 'NOT_PUBLIC'::text, NULL::integer; RETURN;
  END IF;
  -- The debate itself, a debate in an investigation, and a dig a person keeps private (on their copy, a stray of a page whose copy was
  -- gone, or a run whose reservation on a copy still waits for its join) are no public contribution.
  IF p_child_run_id = v_root OR EXISTS (SELECT 1 FROM identity.investigation_member AS member WHERE member.run_id = p_child_run_id)
    OR EXISTS (SELECT 1 FROM held_copy.dig AS held WHERE held.dig_run_id = p_child_run_id)
    OR EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.run_id = p_child_run_id)
    OR EXISTS (SELECT 1 FROM held_copy.reservation AS reserved WHERE reserved.run_id = p_child_run_id) THEN
    RETURN QUERY SELECT 'CONFLICT'::text, NULL::integer; RETURN;
  END IF;
  SELECT * INTO v_row FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_child_run_id;
  IF FOUND THEN
    IF v_row.parent_run_id = p_parent_run_id AND v_row.publication_ref = p_publication_ref THEN
      RETURN QUERY SELECT 'ALREADY'::text, NULL::integer;
    ELSE
      RETURN QUERY SELECT 'CONFLICT'::text, NULL::integer;
    END IF;
    RETURN;
  END IF;
  IF p_parent_run_id <> v_root THEN
    IF NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_parent_run_id
        AND contribution.publication_ref = p_publication_ref AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)) THEN
      RETURN QUERY SELECT 'PARENT_PRIVATE'::text, NULL::integer; RETURN;
    END IF;
    v_step := p_parent_run_id;
    WHILE v_step <> v_root AND v_hops < 12 LOOP
      v_level := v_level + 1;
      v_hops := v_hops + 1;
      SELECT contribution.parent_run_id INTO v_step FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = v_step;
      EXIT WHEN NOT FOUND;
    END LOOP;
  END IF;
  IF v_level > 10 THEN RETURN QUERY SELECT 'TOO_DEEP'::text, NULL::integer; RETURN; END IF;
  INSERT INTO identity.public_contribution (dig_run_id, owner_ref, publication_ref, root_run_id, parent_run_id, position_ref)
  VALUES (p_child_run_id, p_owner_ref, p_publication_ref, v_root, p_parent_run_id, p_position_ref);
  RETURN QUERY SELECT 'JOINED'::text, v_level;
END;
$$;

-- What this step promises, checked when it applies: the join is still owned by the owner of 0137's contributions, a definer with 0147's
-- path; that owner may read the copies' digs, strays and reservations it now looks at; only the API's billing role may run it.
DO $public_join_refuses_a_private_dig$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass);
  v_join text := 'identity.join_public_tree(uuid,uuid,uuid,uuid,text)';
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = pg_catalog.to_regprocedure(v_join) AND procedure.proowner = v_owner
      AND procedure.prosecdef AND procedure.proconfig = ARRAY['search_path=pg_catalog'])
    OR NOT has_function_privilege('debateai_billing_runtime', v_join, 'EXECUTE')
    OR NOT has_schema_privilege(v_owner, pg_catalog.to_regnamespace('held_copy'), 'USAGE')
    OR NOT has_table_privilege(v_owner, 'held_copy.dig', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'held_copy.stray', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'held_copy.reservation', 'SELECT') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_JOIN_REFUSES_A_PRIVATE_DIG_0262_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay',
    'debateai_data_export_worker'] LOOP
    IF has_function_privilege(v_role, v_join, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_JOIN_REFUSES_A_PRIVATE_DIG_0262_DRIFT';
    END IF;
  END LOOP;
END $public_join_refuses_a_private_dig$;
