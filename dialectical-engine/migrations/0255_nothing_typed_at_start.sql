-- 0255 · Start's decision that nothing was typed, kept by the database for the one check after a dig (migrations/lineage/README.md
-- "Nothing typed at Start (0255)").
--
-- Plain words. A dig on a public debate goes public with no check only when the person typed nothing in it and it read no web page
-- (0250's NOTHING_NEW). What the person typed is decided once, at Start, by the API from what the server holds: the dig's question must be
-- exactly the one the server builds itself from a brief written from the public page, each pick a suggestion the page offers as it is,
-- and nothing else of the person's sent. Until this step that decision lived only in the runner's sealed copy of the page, which the
-- database cannot read: 0250's record_verdict re-checked the picks' authors and the web rows, but not the question. Now the decision is a
-- fact of the database, kept in one place, and record_verdict requires it:
--   identity.dig_pick_set.nothing_typed   true only when Start found nothing typed in the dig; false for every set written before this step,
--                                         by the release before, by a private dig (0135's writer) and by the server's own carry-on dig,
--                                         which all count as typed. Written once, with the set, never changed (0135's guard refuses every
--                                         UPDATE of the set, for every role).
--   identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)
--                                         0137's writer of a public dig's picks, word for word as 0171 left it, plus the decision, stored in
--                                         the same INSERT as the set; true only beside picks that are each an AI suggestion. The API's join
--                                         (debateai_billing_runtime) is the only caller, inside the person's own signed-in request. 0137's
--                                         three-argument writer stays for the release before; it writes false.
--   dig_check.read_nothing_typed(uuid)    the runner's read of the decision (false when the dig has no set).
--   dig_check.record_verdict              0250's, word for word, but NOTHING_NEW also needs the dig's set to say nothing_typed.
--   dig_check.record_page_unchecked       0250's, word for word, but a text above a NOTHING_NEW dig is recorded as copied unchecked only
--                                         while the dig still has no web search, page or extract; otherwise NOT_NOTHING_NEW, and the API's
--                                         sweep sends that text through the publication check (a web row written after the verdict is never
--                                         passed over in silence).
-- No question, answer or path text is stored or returned: one yes/no per dig.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
--   drained         it restates two of 0250's functions in place (record_verdict and record_page_unchecked, declared as an amendment of
--                   0250's postcondition) and adds a column with a default to 0135's identity.dig_pick_set (declared as an amendment of 0135's
--                   postcondition, whose digest holds that table's columns). The release before keeps working on it: it never names the
--                   column, so its writers store false, its runner's NOTHING_NEW is then refused and its dig is checked, which is the safe way.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule, as 0250: no relation is created or granted; identity.dig_pick_set keeps its rights.
--
-- Replay-safe in the repository's form: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE FUNCTION, REVOKE and GRANT.

-- 1. The fact ----------------------------------------------------------------------------------------------------------------------
-- A constant default: adding it rewrites no row, and every set already there reads false (typed).
ALTER TABLE identity.dig_pick_set ADD COLUMN IF NOT EXISTS nothing_typed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN identity.dig_pick_set.nothing_typed IS
  'Nothing typed at Start (0255): true only when the API found at Start that the person typed nothing in this dig on a public debate (its question the one the server builds from a public-page brief, each pick a suggestion the page offers as it is). False: typed, or not decided (every set before 0255, a private dig, the server''s carry-on dig). Written once with the set; never changed. A yes/no, never content.';

-- 2. The public dig's picks, with the decision ----------------------------------------------------------------------------------------
-- 0137's writer as 0171 left it (the request owner's check first), the decision last; RECORDED, ALREADY (the set is there: a second write
-- changes nothing, the first decision stays), NOT_A_DIG, NOT_OWNED. 22023 DIG_PICKS_INVALID, also for nothing typed beside a pick that is
-- not an AI suggestion as it was.
CREATE OR REPLACE FUNCTION identity.record_public_dig_picks(p_owner_ref uuid, p_run_id uuid, p_picks jsonb, p_nothing_typed boolean) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_parent uuid;
  v_count integer;
BEGIN
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_nothing_typed IS NULL
    OR p_picks IS NULL OR pg_catalog.jsonb_typeof(p_picks) <> 'array' OR pg_catalog.jsonb_array_length(p_picks) > 16
    OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_picks) AS pick(value)
      WHERE pg_catalog.jsonb_typeof(pick.value) <> 'object'
        OR (SELECT pg_catalog.array_agg(key ORDER BY key) FROM pg_catalog.jsonb_object_keys(pick.value) AS key)
          IS DISTINCT FROM ARRAY['attestation','author','content','kind','place','suggestion_id']
        OR pg_catalog.jsonb_typeof(pick.value->'kind') <> 'string' OR pg_catalog.jsonb_typeof(pick.value->'place') <> 'string'
        OR pg_catalog.jsonb_typeof(pick.value->'author') <> 'string'
        OR pg_catalog.jsonb_typeof(pick.value->'suggestion_id') NOT IN ('string','null')
        OR pg_catalog.jsonb_typeof(pick.value->'content') <> 'object'
        OR pg_catalog.jsonb_typeof(pick.value->'attestation') <> 'string'
        OR (pick.value->>'attestation') !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_PICKS_INVALID';
  END IF;
  SELECT contribution.parent_run_id INTO v_parent FROM identity.public_contribution AS contribution
  WHERE contribution.dig_run_id = p_run_id AND contribution.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_run_id, v_parent)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_run_id, v_parent)::text, 0));
  IF identity.web_evidence_run_owner(p_run_id) IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_OWNED'; END IF;
  IF EXISTS (SELECT 1 FROM identity.dig_pick_set AS pick_set WHERE pick_set.run_id = p_run_id) THEN RETURN 'ALREADY'; END IF;
  -- Nothing typed holds only beside picks that are each a suggestion the page offered as it was.
  IF p_nothing_typed AND EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_picks) AS pick(value) WHERE pick.value->>'author' <> 'AI_SUGGESTION') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_PICKS_INVALID';
  END IF;
  v_count := pg_catalog.jsonb_array_length(p_picks);
  INSERT INTO identity.dig_pick_set (run_id, owner_ref, parent_run_id, position_ref, pick_count, nothing_typed)
  VALUES (p_run_id, p_owner_ref, v_parent, NULL, v_count, p_nothing_typed);
  INSERT INTO identity.dig_pick (run_id, pick_no, owner_ref, kind, suggestion_id, place, author, content_ciphertext, content_attestation)
  SELECT p_run_id, pick.ordinality::smallint, p_owner_ref, pick.value->>'kind', pick.value->>'suggestion_id', pick.value->>'place',
    pick.value->>'author', pick.value->'content', pg_catalog.decode(pick.value->>'attestation', 'hex')
  FROM pg_catalog.jsonb_array_elements(p_picks) WITH ORDINALITY AS pick(value, ordinality)
  ORDER BY pick.ordinality;
  RETURN 'RECORDED';
END;
$$;

-- 3. The runner's read --------------------------------------------------------------------------------------------------------------
-- Whether Start kept that nothing was typed in this dig: false when the dig has no set (not a dig, or its picks never written).
CREATE OR REPLACE FUNCTION dig_check.read_nothing_typed(p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE((SELECT picked.nothing_typed FROM identity.dig_pick_set AS picked WHERE picked.run_id = p_run_id), false)
$$;

-- 4. 0250's verdict, which now needs the fact -----------------------------------------------------------------------------------------
-- Word for word 0250's, but for NOTHING_NEW: the dig's set must say nothing was typed (beside 0250's re-check of the pick authors and the
-- web rows).
CREATE OR REPLACE FUNCTION dig_check.record_verdict(p_run_id uuid, p_round smallint, p_verdict text, p_reason text, p_check_ref uuid,
  p_judged_update_id uuid, p_problem text[], p_proposal jsonb, p_attestation bytea, p_possibly_illegal boolean, p_settings_version bigint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig identity.public_contribution%ROWTYPE;
  v_row identity.path_update%ROWTYPE;
  v_settled text;
BEGIN
  IF p_run_id IS NULL OR p_round IS NULL OR p_verdict IS NULL OR p_verdict NOT IN ('ALLOWED','REFUSED','NOTHING_NEW','OFFER_CHECKED') OR p_check_ref IS NULL
    OR (p_verdict = 'REFUSED') <> (p_reason IS NOT NULL) OR (p_verdict = 'NOTHING_NEW' AND p_round <> 1)
    OR (p_verdict = 'OFFER_CHECKED' AND p_round < 2)
    OR (p_verdict <> 'NOTHING_NEW' AND p_judged_update_id IS NULL) OR (p_proposal IS NULL) <> (p_attestation IS NULL)
    OR (p_verdict <> 'REFUSED' AND (p_proposal IS NOT NULL OR pg_catalog.cardinality(COALESCE(p_problem, '{}'::text[])) > 0))
    OR (p_reason = 'OFF_TOPIC' AND p_proposal IS NOT NULL) OR p_possibly_illegal IS NULL OR (p_possibly_illegal AND p_reason IS DISTINCT FROM 'CONTENT') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID';
  END IF;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM dig_check.verdict AS judged WHERE judged.dig_run_id = p_run_id AND judged.round = p_round) OR v_dig.outcome IS NOT NULL THEN
    RETURN 'ALREADY';
  END IF;
  IF dig_check.current_round(p_run_id) <> p_round THEN RETURN 'NOT_CURRENT'; END IF;
  IF p_verdict = 'NOTHING_NEW' AND (NOT EXISTS (SELECT 1 FROM identity.dig_pick_set AS picked WHERE picked.run_id = p_run_id AND picked.nothing_typed)
      OR EXISTS (SELECT 1 FROM identity.dig_pick AS pick WHERE pick.run_id = p_run_id AND pick.author <> 'AI_SUGGESTION')
      OR EXISTS (SELECT 1 FROM identity.web_search AS searched WHERE searched.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.web_page AS page WHERE page.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.web_extract AS extract WHERE extract.run_id = p_run_id)) THEN
    RETURN 'NOT_NOTHING_NEW';
  END IF;
  IF p_judged_update_id IS NOT NULL THEN
    SELECT judged.* INTO v_row FROM identity.path_update AS judged JOIN identity.path_update_turn AS turn ON turn.update_id = judged.update_id
    WHERE judged.update_id = p_judged_update_id AND judged.run_id = p_run_id AND turn.kind = 'PUBLIC_DIG' AND judged.outcome <> 'FAILED'
      AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later WHERE later.run_id = turn.run_id AND later.climb_step = 0
        AND later.attempt > turn.attempt);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID'; END IF;
  END IF;
  IF p_verdict = 'OFFER_CHECKED' AND NOT EXISTS (SELECT 1 FROM dig_check.verdict AS refused
      JOIN dig_check.submission AS sent ON sent.dig_run_id = refused.dig_run_id AND sent.round = p_round
      WHERE refused.dig_run_id = p_run_id AND refused.round = p_round - 1 AND refused.verdict = 'REFUSED' AND refused.proposal_ciphertext IS NOT NULL
        AND pg_catalog.cardinality(sent.edited_pointers) = 0 AND sent.opened_at IS NOT NULL
        AND v_row.based_on_kind IS NOT DISTINCT FROM refused.judged_base_kind AND v_row.based_on_id IS NOT DISTINCT FROM refused.judged_base_id) THEN
    RETURN 'NOT_AS_OFFERED';
  END IF;
  INSERT INTO dig_check.verdict (dig_run_id, round, verdict, reason, check_ref, judged_update_id, judged_base_kind, judged_base_id,
    problem_pointers, proposal_ciphertext, proposal_attestation, possibly_illegal, taken_from_round, settings_version)
  VALUES (p_run_id, p_round, p_verdict, p_reason, p_check_ref, p_judged_update_id, v_row.based_on_kind, v_row.based_on_id, COALESCE(p_problem, '{}'::text[]),
    p_proposal, p_attestation, p_possibly_illegal, CASE WHEN p_verdict = 'OFFER_CHECKED' THEN p_round - 1 END, p_settings_version);
  v_settled := identity.settle_public_contribution(p_run_id, CASE WHEN p_verdict = 'REFUSED' THEN 'REFUSED' ELSE 'ALLOWED' END, p_check_ref);
  IF v_settled <> 'RECORDED' THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_NOT_SETTLED'; END IF;
  IF p_verdict = 'REFUSED' AND NOT EXISTS (SELECT 1 FROM identity.public_contribution_refusal AS refusal WHERE refusal.dig_run_id = p_run_id) THEN
    INSERT INTO identity.public_contribution_refusal (dig_run_id, reason) VALUES (p_run_id, p_reason);
  END IF;
  RETURN 'RECORDED';
END;
$$;

-- 5. 0250's record of a text copied unchecked, which now reads the web rows again ---------------------------------------------------
CREATE OR REPLACE FUNCTION dig_check.record_page_unchecked(p_source_id uuid, p_dig_run_id uuid, p_kind text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_source_id IS NULL OR p_dig_run_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('PATH','MAIN_ANSWER') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM dig_check.verdict AS judged WHERE judged.dig_run_id = p_dig_run_id AND judged.round = 1 AND judged.verdict = 'NOTHING_NEW')
    OR (p_kind = 'PATH' AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS turn WHERE turn.update_id = p_source_id
      AND turn.run_id = p_dig_run_id AND turn.climb_step > 0))
    OR (p_kind = 'MAIN_ANSWER' AND NOT EXISTS (SELECT 1 FROM identity.main_answer_update AS answer WHERE answer.update_id = p_source_id
      AND answer.trigger_run_id = p_dig_run_id))
    OR EXISTS (SELECT 1 FROM identity.web_search AS searched WHERE searched.run_id = p_dig_run_id)
    OR EXISTS (SELECT 1 FROM identity.web_page AS page WHERE page.run_id = p_dig_run_id)
    OR EXISTS (SELECT 1 FROM identity.web_extract AS extract WHERE extract.run_id = p_dig_run_id) THEN
    RETURN 'NOT_NOTHING_NEW';
  END IF;
  INSERT INTO dig_check.page_unchecked (source_id, dig_run_id, kind, basis) VALUES (p_source_id, p_dig_run_id, p_kind, 'NOTHING_NEW')
  ON CONFLICT (source_id) DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'ALREADY' END;
END;
$$;

-- 6. Owners and grants ------------------------------------------------------------------------------------------------------------
-- The new writer is owned as the writer it supersedes; the reader as 0250's functions are. The two restated functions keep their owner
-- and grants (CREATE OR REPLACE).
DO $nothing_typed_owner$
DECLARE
  v_writer name := (SELECT pg_catalog.pg_get_userbyid(procedure.proowner) FROM pg_catalog.pg_proc AS procedure
    WHERE procedure.oid = 'identity.record_public_dig_picks(uuid,uuid,jsonb)'::regprocedure);
  v_owner name := (SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass);
BEGIN
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.record_public_dig_picks(uuid,uuid,jsonb,boolean) OWNER TO %I', v_writer);
  EXECUTE pg_catalog.format('ALTER FUNCTION dig_check.read_nothing_typed(uuid) OWNER TO %I', v_owner);
END
$nothing_typed_owner$;
REVOKE ALL ON FUNCTION identity.record_public_dig_picks(uuid,uuid,jsonb,boolean) FROM PUBLIC,debateai_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION dig_check.read_nothing_typed(uuid) FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION identity.record_public_dig_picks(uuid,uuid,jsonb,boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION dig_check.read_nothing_typed(uuid) TO debateai_rls_all_accounts;

-- 7. What this step promises, checked when it applies ------------------------------------------------------------------------------
-- The column is there, boolean, required, false by default, with 0135's guard still refusing every UPDATE of the set. The new writer is
-- owned as 0137's, is a definer with 0137's path, and only the API's billing role may run it; the reader and the two restated functions
-- are owned as 0250's, definers with 0250's path; the runner's cross-account marker may run the reader, record_verdict and
-- record_page_unchecked, and the billing role none of them; no other login may run any of the four.
DO $nothing_typed_at_start$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass);
  v_writer oid := (SELECT procedure.proowner FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = 'identity.record_public_dig_picks(uuid,uuid,jsonb)'::regprocedure);
  v_runner text[] := ARRAY['dig_check.read_nothing_typed(uuid)', 'dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)',
    'dig_check.record_page_unchecked(uuid,uuid,text)'];
  v_signature text;
  v_role text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute AS column_ JOIN pg_catalog.pg_attrdef AS fallback ON fallback.adrelid = column_.attrelid
      AND fallback.adnum = column_.attnum
    WHERE column_.attrelid = 'identity.dig_pick_set'::regclass AND column_.attname = 'nothing_typed' AND NOT column_.attisdropped
      AND column_.atttypid = 'boolean'::regtype AND column_.attnotnull AND pg_catalog.pg_get_expr(fallback.adbin, fallback.adrelid) = 'false')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS fired WHERE fired.tgrelid = 'identity.dig_pick_set'::regclass
      AND fired.tgname = 'guard_dig_pick_record' AND fired.tgfoid = 'identity.guard_dig_pick_record()'::regprocedure AND fired.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = 'identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)'::regprocedure
      AND procedure.proowner = v_writer AND procedure.prosecdef AND procedure.proconfig = ARRAY['search_path=pg_catalog'])
    OR NOT has_function_privilege('debateai_billing_runtime', 'identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)', 'EXECUTE')
    OR NOT has_table_privilege(v_writer, 'identity.dig_pick_set', 'INSERT')
    OR NOT has_table_privilege(v_owner, 'identity.dig_pick_set', 'SELECT') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='NOTHING_TYPED_0255_DRIFT';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay',
    'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF has_function_privilege(v_role, 'identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)', 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='NOTHING_TYPED_0255_DRIFT';
    END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY v_runner LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner
        AND procedure.prosecdef AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp'])
      OR NOT has_function_privilege('debateai_rls_all_accounts', v_signature, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='NOTHING_TYPED_0255_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='NOTHING_TYPED_0255_DRIFT'; END IF;
    END LOOP;
  END LOOP;
  -- No login may write or change the set but through the definers.
  FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
    IF has_table_privilege(v_role, 'identity.dig_pick_set', 'INSERT,UPDATE,DELETE,TRUNCATE')
      OR has_column_privilege(v_role, 'identity.dig_pick_set', 'nothing_typed', 'INSERT,UPDATE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='NOTHING_TYPED_0255_DRIFT';
    END IF;
  END LOOP;
END $nothing_typed_at_start$;
