-- 0301 · One dig per open point of a public page (migrations/lineage/README.md "One dig per open point of a public page (0301)").
--
-- Plain words. The answer of a public debate can leave points open ("butter: 180 g or 200 g"). A dig on such a point adds one new path to
-- the page, named after the point ("added:op:" and the point's 32 hexadecimal signs), as a dig on a card under the main question does (0202).
-- One point adds one path: while a dig on it runs, or while its path is on the page, nobody may start another dig on it, and people dig the
-- new path instead. 0202's identity.read_public_card_state answers null for any reference but its three kinds of card, so this step adds one
-- definer beside it:
--   identity.read_public_point_state  for one publication and one reference: FREE, DIGGING or DUG, for the three kinds of card and for an
--                                     open point; null when the publication is not public now or the reference is none of the four. Nothing
--                                     else: no run, no account, no text. It is 0202's function word for word but for that pattern, so the
--                                     cards get the answers they had; what each word means is written in 0202's header.
-- FREE is no proof that the page has that point: every well-formed reference on a public page that nobody dug reads FREE, so whoever starts a
-- dig looks for the point on the public page first.
--
-- It answers and holds nothing, so two people can both pay for a dig on one point, as on a card (0202). The ways in which both digs can still
-- reach the page:
--   two presses        both start within the seconds a start takes, and both read FREE.
--   a paused dig       a dig stopped at its person's month limit frees the point; somebody else digs it; the first goes on later.
--   a reopened dig     a dig whose debate failed frees the point, and its person continues it (0168) or the team reopens it (0257); so does a
--                      dig whose text for the path, or the check on it, could not be made, which may get another try (0196).
--   a changed dig      a dig its check refused frees the point; its owner then sends their own version, and it is checked again (0250).
--   a path put back    staff took out an earlier dig, which hid this path too and freed the point, and put the path back after somebody
--                      else's dig (0150). A dig that staff take out itself stays out.
-- In the first four the later one is written on the earlier one's text, on the same path (path_line_front, 0138). In the last it is not: a dig
-- made while a path was hidden did not read it. A dig that never reaches the page (kept private, taken out, or its path never copied) frees
-- the point too, though its person paid; somebody else then pays for a dig on it.
--
-- The join itself (identity.join_public_tree, newest body in 0263) takes the new kind of reference as it stands.
--
-- Who may call it. EXECUTE is the API's billing role's alone (debateai_billing_runtime), as for 0202's. No route of the product calls it yet:
-- since 0297, Start holds the cards of a dig and the page reads which are taken, and both take 0202's three kinds of card alone. Task 31d
-- decides whether an open point is asked for here or held as a card is.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          one new function, which the release before never calls; nothing earlier is replaced, dropped or granted anew. 0202's
--                   function stays for that release, which runs beside the new one and calls it.
-- n1: keeps-verifier
--   keeps-verifier  nothing of billing, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: it reads 0137's identity.public_contribution, which no request role can SELECT.
--
-- Replay-safe in the repository's form: CREATE OR REPLACE of a name no earlier migration defines.

-- 0202's body, with a fourth kind of reference: an open point, "op:" and 32 hexadecimal signs in lower case.
CREATE OR REPLACE FUNCTION identity.read_public_point_state(p_publication_ref uuid, p_position_ref text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN p_publication_ref IS NULL OR p_position_ref IS NULL OR pg_catalog.length(p_position_ref) > 150
      OR p_position_ref !~ '^added:(w|o:(0|[1-9][0-9]*)|more-kp[0-5][0-9]|op:[0-9a-f]{32})$' THEN NULL
    WHEN debate.run_id IS NULL OR NOT core.run_is_published(debate.run_id, p_publication_ref) THEN NULL
    WHEN EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
        JOIN identity.path_update_turn AS turn ON turn.run_id = contribution.dig_run_id AND turn.kind = 'PUBLIC_DIG'
        JOIN identity.path_update AS own ON own.update_id = turn.update_id AND own.outcome <> 'FAILED'
      WHERE contribution.publication_ref = p_publication_ref AND contribution.parent_run_id = debate.run_id AND contribution.position_ref = p_position_ref
        AND contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)
        AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later
          WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt)
        AND (EXISTS (SELECT 1 FROM identity.public_debate_update AS copy WHERE copy.update_id = turn.update_id AND copy.publication_ref = p_publication_ref
              AND NOT identity.public_review_row_off(p_publication_ref, copy.update_id, copy.dig_run_id, copy.update_seq))
          OR (NOT EXISTS (SELECT 1 FROM identity.public_debate_update AS copy WHERE copy.update_id = turn.update_id)
            AND NOT EXISTS (SELECT 1 FROM identity.public_page_skip AS skip WHERE skip.source_id = turn.update_id)))) THEN 'DUG'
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

-- Owned by the owner of 0202's function (0115's export owner); the step refuses to apply where that owner could not read what the read reads
-- or run what it runs, so it never meets a table or function it cannot use.
-- n1: reviewed sets the owner of the one function this step creates and checks what that owner may read and run; the release before never calls it
DO $public_open_point_dig_owner$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_public_point_state(uuid,text) OWNER TO %I', v_owner);
  IF NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.path_update_turn', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.path_update', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_debate_update', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.public_page_skip', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'core.work_item', 'SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner, 'identity.run_pause_event', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_dig_out(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.public_review_row_off(uuid,uuid,uuid,integer)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_is_published(uuid,uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'core.run_of_publication(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='PUBLIC_OPEN_POINT_DIG_OWNER_UNABLE';
  END IF;
END
$public_open_point_dig_owner$;

REVOKE ALL ON FUNCTION identity.read_public_point_state(uuid,text)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;
-- The asks route, on the API's request login, as 0202's.
GRANT EXECUTE ON FUNCTION identity.read_public_point_state(uuid,text) TO debateai_billing_runtime;
