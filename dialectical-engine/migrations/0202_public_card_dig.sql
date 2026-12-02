-- 0202 · One dig per card under a public debate's main question (migrations/lineage/README.md "One dig per card under a public
-- debate's main question (0202)").
--
-- Plain words. On a public debate a dig on a card under the main question ("what would change the answer", an objection, a path
-- left out before Start) adds one new path to the page, named after its card ("added:w", "added:o:3", "added:more-kp07"). One
-- card adds one path: once a dig on the card is running, or its path is on the page, nobody may start another dig on that card,
-- and people dig the new path instead. The API's request login cannot see another person's dig, so this step adds two definers:
--   identity.read_public_card_state   for one publication and one card reference: FREE, DIGGING or DUG; null when the
--                                     publication is not public now or the reference names no card. Nothing else: no run, no
--                                     account, no text. The asks route reads it before anything is charged.
--   identity.join_public_card_dig     the card dig's join: under the same per-publication lock 0147's identity.join_public_tree
--                                     takes, TAKEN when the card is not FREE, else that very join, called unchanged under the
--                                     debate itself. So two presses in the same instant never both join on one card.
-- A card is DIGGING while a dig joined on its reference under the debate itself has no decided result, its run still belongs to a
-- live account, its own debate has not failed and it is not paused at the month wall. It is DUG while such a dig is allowed and no
-- review took it out (its path is on the page, or about to be). A dig the check kept private, one a review took out, one whose own
-- debate failed and one settled UNAVAILABLE free the card. A failed dig a later release reopens (0196) is undecided again, and holds
-- the card again from then on; a second dig admitted meanwhile writes on the same path after it, through the path's line.
-- A paused dig frees the card: it goes on in the next month and then writes on the same path too, through the line.
--
-- Who may call them. EXECUTE is the API's billing role's alone (debateai_billing_runtime), as for 0147's join and its read of a
-- dig's parent: the asks route calls both on the request login. The join asks 0131's identity.page_memory_run_owned of the dig's
-- own run before anything else, as 0147's join does.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new functions, which the release before never calls; no table, no column, no earlier
--                   function and no grant of an earlier object changes. 0147's join is called, never replaced.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: it reads 0137's identity.public_contribution, which no request role can SELECT.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of names no earlier migration defines.

-- One card under a public debate's main question: FREE, DIGGING or DUG; null when the debate is not public now or the reference
-- names no card.
CREATE OR REPLACE FUNCTION identity.read_public_card_state(p_publication_ref uuid, p_position_ref text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN p_publication_ref IS NULL OR p_position_ref IS NULL OR p_position_ref !~ '^added:[\x21\x23-\x5b\x5d-\x7e]{1,144}$' THEN NULL
    WHEN debate.run_id IS NULL OR NOT core.run_is_published(debate.run_id, p_publication_ref) THEN NULL
    WHEN EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.publication_ref = p_publication_ref AND contribution.parent_run_id = debate.run_id AND contribution.position_ref = p_position_ref
        AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)) THEN 'DUG'
    WHEN EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.publication_ref = p_publication_ref AND contribution.parent_run_id = debate.run_id AND contribution.position_ref = p_position_ref
        AND contribution.outcome IS NULL AND identity.web_evidence_run_owner(contribution.dig_run_id) IS NOT NULL
        AND NOT identity.public_review_dig_out(contribution.dig_run_id)
        AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = contribution.dig_run_id AND work.state = 'FAILED')
        AND NOT COALESCE((SELECT pause.kind = 'PAUSED' FROM identity.run_pause_event AS pause WHERE pause.run_id = contribution.dig_run_id
          ORDER BY pause.event_no DESC LIMIT 1), false)) THEN 'DIGGING'
    ELSE 'FREE' END
  FROM (SELECT core.run_of_publication(p_publication_ref) AS run_id) AS debate
$$;

-- A card dig's join: 0147's join under the debate itself, refused TAKEN while the card is not free. The lock is 0147's own, so the
-- card's state cannot change between the question and the join. A dig that already joined answers as 0147's join does (ALREADY).
CREATE OR REPLACE FUNCTION identity.join_public_card_dig(p_owner_ref uuid, p_publication_ref uuid, p_child_run_id uuid, p_position_ref text)
RETURNS TABLE (outcome text, dig_level integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
#variable_conflict use_column
DECLARE
  v_root uuid;
BEGIN
  IF p_owner_ref IS NULL OR p_publication_ref IS NULL OR p_child_run_id IS NULL
    OR p_position_ref IS NULL OR p_position_ref !~ '^added:[\x21\x23-\x5b\x5d-\x7e]{1,144}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_CARD_JOIN_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));
  IF NOT identity.page_memory_run_owned(p_owner_ref, p_child_run_id) THEN
    RETURN QUERY SELECT 'NOT_OWNED'::text, NULL::integer; RETURN;
  END IF;
  v_root := core.run_of_publication(p_publication_ref);
  IF v_root IS NULL OR NOT core.run_is_published(v_root, p_publication_ref) THEN
    RETURN QUERY SELECT 'NOT_PUBLIC'::text, NULL::integer; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_child_run_id)
    AND identity.read_public_card_state(p_publication_ref, p_position_ref) IS DISTINCT FROM 'FREE' THEN
    RETURN QUERY SELECT 'TAKEN'::text, NULL::integer; RETURN;
  END IF;
  RETURN QUERY SELECT joined.outcome, joined.dig_level
    FROM identity.join_public_tree(p_owner_ref, p_publication_ref, v_root, p_child_run_id, p_position_ref) AS joined;
END;
$$;

-- Owned by the owner of 0147's join and 0137's contributions (0115's export owner); the step refuses to apply where that owner could
-- not read what the read reads or run what the two run, so neither ever meets a function it cannot run.
-- n1: reviewed sets the owner of the two functions this step creates and checks what that owner may read and run; the release before never calls them
DO $public_card_dig_owner$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_card_state(uuid,text) OWNER TO %I', v_owner);
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.join_public_card_dig(uuid,uuid,uuid,text) OWNER TO %I', v_owner);
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.run_pause_event', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.join_public_tree(uuid,uuid,uuid,uuid,text)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.page_memory_run_owned(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_dig_out(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_is_published(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_of_publication(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_CARD_DIG_OWNER_UNABLE';
  END IF;
END
$public_card_dig_owner$;

REVOKE ALL ON FUNCTION identity.read_public_card_state(uuid,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION identity.join_public_card_dig(uuid,uuid,uuid,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The asks route, on the API's request login, as 0147's read of a dig's parent and its join.
GRANT EXECUTE ON FUNCTION identity.read_public_card_state(uuid,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION identity.join_public_card_dig(uuid,uuid,uuid,text) TO debateai_billing_runtime;
