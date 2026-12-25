-- 0303 · An open point of a public page is held as a card is (migrations/lineage/README.md "An open point is held as a card is (0303)").
--
-- Plain words. The answer of a public debate can leave points open ("butter: 180 g or 200 g"), and a dig on such a point adds one new path to
-- the page, named after the point ("added:op:" and its 32 hexadecimal signs, 0302). The owner, 25 December 2026, asked what happens when two
-- people press on the same point in the same second: "One goes on". So Start takes the point before anything is charged, under the public
-- tree's lock, as it takes a card since 0297: one press has it, and the other is told and pays nothing. This step adds:
--   identity.public_point_hold     the point of a Start that has not joined yet: the run it is for (its id chosen by the API before the run is
--                                  made), the person, the debate and the point. The join takes the row away, and so does a Start that ends
--                                  without a run. A hold nobody took away stops counting after ten minutes, 0297's time for a card.
--   identity.hold_public_point     the point free, or not held: HELD; NOT_PUBLIC; CARD_TAKEN with how far the other dig got.
--   identity.join_public_point     0147's join on the point's reference. A run whose hold stands joins; one with no hold joins only if the point is
--                                  free (CARD_TAKEN otherwise).
--   identity.release_public_point  a Start that made no contribution gives its point back.
--   identity.read_public_points    every open point of a debate that is not free, with how far its dig got: DIGGING, ARRIVING or DUG, 0297's words.
--                                  References only: no run, no account, no text.
--   identity.public_point_taken    the one rule all of them read, a helper no login runs: 0302's identity.read_public_point_state, and DIGGING
--                                  while a hold stands on a point that function calls free.
-- So a dig that failed, was paused, was kept private or was taken off by a review frees its point, and holds it again if it goes on (0302).
-- A dig on an open point is on that point alone: it is never linked with cards, and no table keeps a second place of it.
--
-- Why beside 0297 and not in it. The releases before this one start on this database (beside it while it is uploaded, and after a way back) and
-- compare every step they know with its recorded digest. 0297's digest holds its tables' CHECKs and its functions, so a fourth kind of
-- reference written there would keep those releases from starting (AMENDMENT_BINDING_DRIFT), and an expand step may not replace an earlier
-- function (N1_FORBIDDEN_REPLACE). Here nothing of 0297 or 0302 changes, so for the three kinds of card every answer is the one it was.
--
-- Who may call what. No login has a right on the table. The API's billing role, in the person's own request: the hold, the join and the release.
-- The page's read is debateai_runtime's, as 0297's.
--
-- Not in the person's export: a hold, which lives for the seconds of a Start.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new table and five new functions, which the release before never touches; no column, constraint, trigger, function or
--                   grant of an earlier object changes. That release starts no dig on an open point of no path, so it takes none from here.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT the new table.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, the trigger dropped if it exists and created again, and CREATE OR
-- REPLACE of names no earlier migration defines.

-- 1. The point of a Start that has not joined yet --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS identity.public_point_hold (
  run_id uuid PRIMARY KEY,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  publication_ref uuid NOT NULL REFERENCES serve.publication_snapshot(publication_ref),
  position_ref text NOT NULL CONSTRAINT public_point_hold_position_check CHECK (position_ref ~ '^added:op:[0-9a-f]{32}$'),
  held_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS public_point_hold_publication ON identity.public_point_hold (publication_ref);
CREATE INDEX IF NOT EXISTS public_point_hold_owner ON identity.public_point_hold (owner_ref);
SELECT core.install_truncate_guard('identity.public_point_hold');
DROP TRIGGER IF EXISTS reject_mutation ON identity.public_point_hold;
CREATE TRIGGER reject_mutation BEFORE UPDATE ON identity.public_point_hold FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 2. The one rule --------------------------------------------------------------------------------------------------------------------
-- FREE, DIGGING or DUG for one open point; null when the debate is not public now or the reference names no open point. A helper no login runs.
CREATE OR REPLACE FUNCTION identity.public_point_taken(p_publication_ref uuid, p_position_ref text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN dug.state = 'FREE' AND EXISTS (SELECT 1 FROM identity.public_point_hold AS hold
      WHERE hold.publication_ref = p_publication_ref AND hold.position_ref = p_position_ref
        AND hold.held_at > pg_catalog.clock_timestamp() - interval '10 minutes') THEN 'DIGGING' ELSE dug.state END
  FROM (SELECT CASE WHEN p_position_ref ~ '^added:op:[0-9a-f]{32}$' THEN identity.read_public_point_state(p_publication_ref, p_position_ref) END AS state) AS dug
$$;

-- 3. Start's three steps, on the billing role, in the person's own request --------------------------------------------------------------
-- p_run_id: the id of the run the API makes next for this dig, chosen by the server (never by the page) and given to the run's creation.
CREATE OR REPLACE FUNCTION identity.hold_public_point(p_owner_ref uuid, p_publication_ref uuid, p_run_id uuid, p_position_ref text)
RETURNS TABLE(outcome text, point_state text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_state text;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_run_id IS NULL OR p_position_ref IS NULL OR NOT p_position_ref ~ '^added:op:[0-9a-f]{32}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_POINT_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  -- The run is to be made after this hold: an id a run or a hold already has, a card's too, is no new run's.
  IF EXISTS (SELECT 1 FROM core.run AS run WHERE run.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM identity.public_card_hold AS hold WHERE hold.run_id = p_run_id)
    OR EXISTS (SELECT 1 FROM identity.public_point_hold AS hold WHERE hold.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_POINT_INVALID';
  END IF;
  v_state := identity.public_point_taken(p_publication_ref, p_position_ref);
  IF v_state IS NULL THEN
    RETURN QUERY SELECT 'NOT_PUBLIC'::text, NULL::text; RETURN;
  END IF;
  DELETE FROM identity.public_point_hold AS hold WHERE hold.publication_ref = p_publication_ref
    AND hold.held_at <= pg_catalog.clock_timestamp() - interval '10 minutes';
  IF v_state <> 'FREE' THEN
    RETURN QUERY SELECT 'CARD_TAKEN'::text, v_state; RETURN;
  END IF;
  INSERT INTO identity.public_point_hold (run_id, owner_ref, publication_ref, position_ref) VALUES (p_run_id, p_owner_ref, p_publication_ref, p_position_ref);
  RETURN QUERY SELECT 'HELD'::text, NULL::text;
END;
$$;

-- 0147's outcomes, and CARD_TAKEN. The hold decides, not its age: a run charged for this point is never turned away because Start was slow.
CREATE OR REPLACE FUNCTION identity.join_public_point(p_owner_ref uuid, p_publication_ref uuid, p_parent_run_id uuid, p_child_run_id uuid, p_position_ref text)
RETURNS TABLE(outcome text, dig_level integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
  v_joined record;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_child_run_id IS NULL OR p_position_ref IS NULL OR NOT p_position_ref ~ '^added:op:[0-9a-f]{32}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_POINT_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  IF NOT EXISTS (SELECT 1 FROM identity.public_point_hold AS hold WHERE hold.run_id = p_child_run_id AND hold.owner_ref = p_owner_ref
      AND hold.publication_ref = p_publication_ref AND hold.position_ref = p_position_ref)
    AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_child_run_id)
    AND identity.public_point_taken(p_publication_ref, p_position_ref) <> 'FREE' THEN
    RETURN QUERY SELECT 'CARD_TAKEN'::text, NULL::integer; RETURN;
  END IF;
  SELECT joined.outcome, joined.dig_level INTO v_joined
    FROM identity.join_public_tree(p_owner_ref, p_publication_ref, p_parent_run_id, p_child_run_id, p_position_ref) AS joined;
  DELETE FROM identity.public_point_hold AS hold WHERE hold.run_id = p_child_run_id AND hold.owner_ref = p_owner_ref;
  RETURN QUERY SELECT v_joined.outcome::text, v_joined.dig_level::integer;
END;
$$;

-- A Start that ended without a contribution gives its point back. RELEASED or NONE.
CREATE OR REPLACE FUNCTION identity.release_public_point(p_owner_ref uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_POINT_INVALID'; END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH';
  END IF;
  DELETE FROM identity.public_point_hold AS hold WHERE hold.run_id = p_run_id AND hold.owner_ref = p_owner_ref;
  RETURN CASE WHEN FOUND THEN 'RELEASED' ELSE 'NONE' END;
END;
$$;

-- 4. What a page shows of the points --------------------------------------------------------------------------------------------------
-- [{"card", "state"}, ...], 0297's shape: every open point of the debate that is not free, once. DUG once an allowed dig's path stands on the
-- page, ARRIVING while it is about to; 0302 calls both DUG. Null: the debate is not public now.
CREATE OR REPLACE FUNCTION identity.read_public_points(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('card', point.ref, 'state', point.state) ORDER BY point.ref)
    FROM (SELECT named.ref, CASE WHEN taken.state = 'DUG' AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
          JOIN identity.path_update_turn AS turn ON turn.run_id = contribution.dig_run_id AND turn.kind = 'PUBLIC_DIG'
          JOIN identity.public_debate_update AS copy ON copy.update_id = turn.update_id AND copy.publication_ref = p_publication_ref
        WHERE contribution.publication_ref = p_publication_ref AND contribution.position_ref = named.ref AND contribution.outcome = 'ALLOWED'
          AND NOT identity.public_review_dig_out(contribution.dig_run_id)
          AND NOT identity.public_review_row_off(p_publication_ref, copy.update_id, copy.dig_run_id, copy.update_seq)) THEN 'ARRIVING' ELSE taken.state END AS state
      FROM (SELECT contribution.position_ref AS ref FROM identity.public_contribution AS contribution
            WHERE contribution.publication_ref = p_publication_ref AND contribution.position_ref ~ '^added:op:[0-9a-f]{32}$'
          UNION SELECT hold.position_ref FROM identity.public_point_hold AS hold WHERE hold.publication_ref = p_publication_ref) AS named
        CROSS JOIN LATERAL (SELECT identity.public_point_taken(p_publication_ref, named.ref) AS state) AS taken
      WHERE taken.state <> 'FREE') AS point), '[]'::jsonb)
  FROM (SELECT core.run_of_publication(p_publication_ref) AS run_id) AS debate
  WHERE debate.run_id IS NOT NULL AND core.run_is_published(debate.run_id, p_publication_ref)
$$;

-- 5. Owners and grants ---------------------------------------------------------------------------------------------------------------
-- Everything is kept by the owner of 0137's contributions, as 0297's; the step refuses to apply where that owner could not read what the rule
-- reads or run what it runs.
-- n1: reviewed sets the owner of the one table and five functions this step creates and checks what that owner may read and run; the release before never touches them
DO $public_open_point_hold_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass;
  EXECUTE pg_catalog.format('ALTER TABLE identity.public_point_hold OWNER TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY['identity.public_point_taken(uuid,text)', 'identity.hold_public_point(uuid,uuid,uuid,text)',
    'identity.join_public_point(uuid,uuid,uuid,uuid,text)', 'identity.release_public_point(uuid,uuid)', 'identity.read_public_points(uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.public_contribution', 'identity.path_update_turn', 'identity.public_debate_update',
        'identity.public_card_hold', 'core.run']::regclass[]) AS t(rel)
      WHERE NOT pg_catalog.has_table_privilege(v_owner, t.rel, 'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['identity.read_public_point_state(uuid,text)', 'identity.public_review_dig_out(uuid)',
        'identity.public_review_row_off(uuid,uuid,uuid,integer)', 'core.run_is_published(uuid,uuid)', 'core.run_of_publication(uuid)',
        'identity.request_owner_matches(uuid)', 'identity.join_public_tree(uuid,uuid,uuid,uuid,text)']::regprocedure[]) AS f(fn)
      WHERE NOT pg_catalog.has_function_privilege(v_owner, f.fn, 'EXECUTE')) THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_OPEN_POINT_HOLD_OWNER_UNABLE';
  END IF;
END
$public_open_point_hold_owner$;

REVOKE ALL ON identity.public_point_hold
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION identity.public_point_taken(uuid,text), identity.hold_public_point(uuid,uuid,uuid,text), identity.join_public_point(uuid,uuid,uuid,uuid,text),
  identity.release_public_point(uuid,uuid), identity.read_public_points(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner,debateai_rls_all_accounts;
-- The asks route, on the API's request login, as 0297's.
GRANT EXECUTE ON FUNCTION identity.hold_public_point(uuid,uuid,uuid,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.join_public_point(uuid,uuid,uuid,uuid,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.release_public_point(uuid,uuid) TO debateai_billing_runtime;
-- The public page's read, as 0297's.
GRANT EXECUTE ON FUNCTION identity.read_public_points(uuid) TO debateai_runtime;
