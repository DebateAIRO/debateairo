-- 0264 · The list of a person's private copies, for "My questions", and the public names of the page rows a copy's digs hang under
-- (migrations/lineage/README.md "The list of a person's private copies (0264)").
--
-- Plain words. Until this step every read of a person's private copy needed the public debate up front (0256's read_own_copy, 0262's
-- read_own_page), and nothing listed them. "My questions" shows one line per public debate the person keeps something private on. This
-- step adds the one reader that lists them, for the person only, newest activity first, with ids, states, counts and times. It reads no
-- text and no sealed envelope of a copy (no turn's row, no main-answer version, no input, no material), so its cost does not grow with what
-- the copies hold.
--
--   held_copy.list_own_copies(uuid)   {copies: [...], more}: one entry per public debate on which the person still has something the
--                                     copy's one Delete would take (0262's read_own_page answers for exactly these): their live copy, a dig
--                                     of a copy of theirs already marked deleted whose own debate is still there, a stray, or a run made for
--                                     a reservation. Each entry: publication_ref; page_state (0256's page_state, as read_own_page gives it:
--                                     OPEN, UNDER_REVIEW or TAKEN_DOWN); copy (LIVE, or GONE when no live copy is left and only things to
--                                     delete remain); made_at and rests_on_at of the live copy (null when GONE); dig_count (the live copy's
--                                     digs); running (a dig of the live copy, or a stray, works now: 0256's copy_running, and the same test
--                                     for a stray's run); waiting (a reservation of the page less than an hour old: a dig is just
--                                     starting, as read_own_page's reserved); stray_count; left_count (the digs of copies marked deleted
--                                     and the runs made for a reservation not joined yet, which the Delete also takes); last_activity_at
--                                     (the newest of the live copy's making, a dig joining, a dig's round ending, a stray, a reservation
--                                     whose run was made). Newest activity first, at most 50; more is true when there are more, and the
--                                     older ones are then not listed (each is still read and deleted on its own public debate).
--                                     The API's billing role only, answering only inside the person's own signed-in request (0130's
--                                     context); null outside one. Nothing about anyone else's copies.
--   held_copy.read_own_parent_refs(uuid,uuid)
--                                     [{dig_run_id, parent_public_ref}]: for each dig of the person's live copy of one public debate made
--                                     under a place another person's public dig found, the page's public reference of that dig's row
--                                     (0149's identity.public_update_ref.public_ref), the only name the pages ever show for a row. 0256
--                                     keeps the row's own id on the dig (parent_update_id), which the runner works with and which 0149 keeps
--                                     on the server: it is worked out from the digger's run id. The API draws the copy's rows under this
--                                     public name. The API's billing role only, inside the person's own signed-in request; null outside one.
--                                     0256's read_own_copy and 0262's read_own_page stay as they are: what the runner reads does not change.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new functions in 0256's schema, which the release before never calls. No earlier table, function,
--                   trigger, CHECK or grant changes: 0256's page_state and copy_running are called, not changed.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no relation is created or granted; the function answers only inside the owner's own
--                   signed-in request, never outside a request.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE FUNCTION of names no earlier migration defines.

CREATE OR REPLACE FUNCTION held_copy.list_own_copies(p_owner_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_refs uuid[];
  v_ats timestamptz[];
  v_copies jsonb;
BEGIN
  IF p_owner_ref IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  -- The pages, newest activity first, one more than the ceiling so the answer can say whether there are more. Every source here and in
  -- each entry below is read by the person's own index of its table; a dig's run that is gone takes its dig's rows with it (0256's cascades), so a page whose things
  -- are all gone is not listed.
  SELECT pg_catalog.array_agg(ordered.publication_ref ORDER BY ordered.last_at DESC, ordered.publication_ref),
    pg_catalog.array_agg(ordered.last_at ORDER BY ordered.last_at DESC, ordered.publication_ref)
  INTO v_refs, v_ats
  FROM (SELECT activity.publication_ref, pg_catalog.max(activity.at) AS last_at FROM (
        SELECT copy.publication_ref, copy.made_at AS at FROM held_copy.copy AS copy
        WHERE copy.owner_ref = p_owner_ref AND copy.deleted_at IS NULL
        UNION ALL SELECT copy.publication_ref, dig.joined_at FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id
        WHERE dig.owner_ref = p_owner_ref
        UNION ALL SELECT copy.publication_ref, ended.recorded_at FROM held_copy.dig_end AS ended JOIN held_copy.copy AS copy ON copy.copy_id = ended.copy_id
        WHERE ended.owner_ref = p_owner_ref
        UNION ALL SELECT stray.publication_ref, stray.recorded_at FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref
        UNION ALL SELECT reservation.publication_ref, reservation.reserved_at FROM held_copy.reservation AS reservation
        WHERE reservation.owner_ref = p_owner_ref
          AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = reservation.run_id)) AS activity
      GROUP BY activity.publication_ref
      ORDER BY pg_catalog.max(activity.at) DESC, activity.publication_ref
      LIMIT 51) AS ordered;
  IF v_refs IS NULL THEN RETURN pg_catalog.jsonb_build_object('copies', '[]'::jsonb, 'more', false); END IF;
  -- The person's own digs with their copy's page and whether it is marked deleted, read once by the dig's owner index and each copy's key:
  -- the digs of their deleted copies are counted from these, so no other person's copy of the same debate is walked to find them (deleted
  -- copies have no index of their owner).
  WITH mine AS MATERIALIZED (SELECT copy.publication_ref, copy.deleted_at IS NOT NULL AS gone
    FROM held_copy.dig AS dig JOIN held_copy.copy AS copy ON copy.copy_id = dig.copy_id WHERE dig.owner_ref = p_owner_ref)
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('publication_ref', page.publication_ref,
      'page_state', held_copy.page_state(page.publication_ref),
      'copy', CASE WHEN live.copy_id IS NULL THEN 'GONE' ELSE 'LIVE' END,
      'made_at', live.made_at, 'rests_on_at', live.rests_on_at,
      'dig_count', CASE WHEN live.copy_id IS NULL THEN 0
        ELSE (SELECT pg_catalog.count(*)::integer FROM held_copy.dig AS dig WHERE dig.copy_id = live.copy_id) END,
      'running', (live.copy_id IS NOT NULL AND held_copy.copy_running(live.copy_id))
        OR EXISTS (SELECT 1 FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref AND stray.publication_ref = page.publication_ref
          AND EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = stray.run_id AND work.state NOT IN ('DONE','FAILED'))
          AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = stray.run_id
            ORDER BY pause.event_no DESC LIMIT 1), false)),
      'waiting', EXISTS (SELECT 1 FROM held_copy.reservation AS waiting WHERE waiting.owner_ref = p_owner_ref
        AND waiting.publication_ref = page.publication_ref AND waiting.reserved_at > pg_catalog.clock_timestamp() - interval '1 hour'),
      'stray_count', (SELECT pg_catalog.count(*)::integer FROM held_copy.stray AS stray WHERE stray.owner_ref = p_owner_ref
        AND stray.publication_ref = page.publication_ref),
      'left_count', (SELECT pg_catalog.count(*)::integer FROM mine WHERE mine.publication_ref = page.publication_ref AND mine.gone)
        + (SELECT pg_catalog.count(*)::integer FROM held_copy.reservation AS reservation WHERE reservation.owner_ref = p_owner_ref
          AND reservation.publication_ref = page.publication_ref
          AND EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = reservation.run_id)),
      'last_activity_at', page.last_at) ORDER BY page.place), '[]'::jsonb)
  INTO v_copies
  FROM ROWS FROM (pg_catalog.unnest(v_refs[1:50]), pg_catalog.unnest(v_ats[1:50])) WITH ORDINALITY AS page(publication_ref, last_at, place)
    LEFT JOIN held_copy.copy AS live ON live.owner_ref = p_owner_ref AND live.publication_ref = page.publication_ref AND live.deleted_at IS NULL;
  RETURN pg_catalog.jsonb_build_object('copies', v_copies, 'more', pg_catalog.array_length(v_refs, 1) > 50);
END;
$$;

-- The public names of the page rows the live copy's digs hang under, for the person's own reads of their copy. A dig whose parent is the
-- debate itself, or one of the copy's own digs, has no page row and is not listed.
CREATE OR REPLACE FUNCTION held_copy.read_own_parent_refs(p_owner_ref uuid, p_publication_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  RETURN (SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dig_run_id', dig.dig_run_id, 'parent_public_ref', reference.public_ref)
      ORDER BY dig.dig_order), '[]'::jsonb)
    FROM held_copy.copy AS copy JOIN held_copy.dig AS dig ON dig.copy_id = copy.copy_id
      JOIN identity.public_update_ref AS reference ON reference.update_id = dig.parent_update_id
    WHERE copy.owner_ref = p_owner_ref AND copy.publication_ref = p_publication_ref AND copy.deleted_at IS NULL
      AND dig.parent_kind = 'PUBLIC' AND dig.parent_update_id IS NOT NULL);
END;
$$;

-- One owner, then the grants. The functions are the owner's of 0256's objects (the owner of 0137's contributions), who owns the tables they
-- read and the two helpers the list calls, and who may read 0149's public references.
-- n1: reviewed gives only this step's two new held_copy functions the owner of 0256's objects; touches no earlier object
DO $private_copy_list_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass;
  FOREACH v_name IN ARRAY ARRAY['held_copy.list_own_copies(uuid)', 'held_copy.read_own_parent_refs(uuid,uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$private_copy_list_owner$;

REVOKE ALL ON FUNCTION held_copy.list_own_copies(uuid), held_copy.read_own_parent_refs(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION held_copy.list_own_copies(uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION held_copy.read_own_parent_refs(uuid,uuid) TO debateai_billing_runtime;

-- What this step promises, checked when it applies: each function shares 0256's owner, is a definer with the pinned path, and that owner
-- may call the two helpers and read what they read; the billing role may run them and no other login may; held_copy now holds 48
-- functions (0256's 28, 0262's 18 and these two) and still 13 tables.
DO $private_copy_list_contract$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'held_copy.copy'::regclass);
  v_api text[] := ARRAY['held_copy.list_own_copies(uuid)', 'held_copy.read_own_parent_refs(uuid,uuid)'];
  v_signature text;
  v_role text;
BEGIN
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p WHERE p.pronamespace = pg_catalog.to_regnamespace('held_copy')) <> 48
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('held_copy') AND c.relkind = 'r') <> 13
    OR NOT has_function_privilege(v_owner, 'held_copy.page_state(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'held_copy.copy_running(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'rls.context_owner_ref()', 'EXECUTE')
    OR NOT has_column_privilege(v_owner, 'core.work_item', 'run_id', 'SELECT')
    OR NOT has_column_privilege(v_owner, 'core.work_item', 'state', 'SELECT')
    OR NOT has_column_privilege(v_owner, 'core.run_content_attestation_secret', 'run_id', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.run_pause_event', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.public_update_ref', 'SELECT')
    OR NOT has_schema_privilege('debateai_billing_runtime', pg_catalog.to_regnamespace('held_copy'), 'USAGE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_LIST_0264_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_api LOOP
    IF pg_catalog.to_regprocedure(v_signature) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
        WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner AND procedure.prosecdef
          AND procedure.provolatile = 's' AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp'])
      OR NOT has_function_privilege('debateai_billing_runtime', v_signature, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_LIST_0264_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay',
      'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_COPY_LIST_0264_DRIFT'; END IF;
    END LOOP;
  END LOOP;
END $private_copy_list_contract$;
